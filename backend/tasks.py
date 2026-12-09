"""
@intent: Background crawl and curriculum parsing pipeline shared by FastAPI BackgroundTasks and optional Celery workers.
@hard-gate: Validate crawl URLs against SSRF (http/https + non-private/non-loopback/non-link-local/non-reserved/non-multicast IPs) and constrain all task/crawl/curriculum file paths strictly inside their data directories.
"""
import ipaddress
import json
import logging
import os
import re
import socket
import subprocess
from urllib.parse import urlparse

from backend.celery_app import celery_app
from backend.parser import prune_html
from backend.gemini_parser import parse_curriculum_text

logger = logging.getLogger(__name__)

_SAFE_ID_RE = re.compile(r"^[A-Za-z0-9_-]{1,128}$")


def _is_disallowed_ip(ip_obj: ipaddress.IPv4Address | ipaddress.IPv6Address) -> bool:
    """Return True if the IP address is non-global or belongs to a private, loopback, link-local, multicast, reserved, or unspecified range."""
    if isinstance(ip_obj, ipaddress.IPv6Address) and ip_obj.ipv4_mapped is not None:
        ip_obj = ip_obj.ipv4_mapped
    return (
        (not ip_obj.is_global)
        or ip_obj.is_private
        or ip_obj.is_loopback
        or ip_obj.is_link_local
        or ip_obj.is_reserved
        or ip_obj.is_multicast
        or ip_obj.is_unspecified
    )


def validate_and_pin_crawl_url(url: str) -> tuple[str, str]:
    """
    Validate a registrar crawl URL against SSRF and return `(normalized_url, pinned_ip)`.
    Requires http/https scheme, valid hostname, no embedded credentials,
    and rejects any non-global or resolved private/loopback/CGNAT/reserved IP.
    """
    if not isinstance(url, str) or not url.strip():
        raise ValueError("Crawl URL is required.")

    normalized = url.strip()
    parsed = urlparse(normalized)

    if parsed.scheme.lower() not in ("http", "https"):
        raise ValueError("Crawl URL must use http or https scheme.")

    if parsed.username or parsed.password:
        raise ValueError("Crawl URL must not contain embedded credentials.")

    hostname = parsed.hostname
    if not hostname:
        raise ValueError("Crawl URL must include a valid hostname.")

    port = parsed.port or (443 if parsed.scheme.lower() == "https" else 80)

    # First check if hostname is a literal IP address
    try:
        literal_ip = ipaddress.ip_address(hostname)
    except ValueError:
        literal_ip = None

    if literal_ip is not None:
        if _is_disallowed_ip(literal_ip):
            raise ValueError("Crawl URL targets a disallowed IP range.")
        return normalized, str(literal_ip)

    # Resolve hostname via DNS and verify every returned IP address
    try:
        addr_infos = socket.getaddrinfo(hostname, port, type=socket.SOCK_STREAM)
    except socket.gaierror as exc:
        logger.warning("SSRF validator failed to resolve hostname %r: %s", hostname, exc)
        raise ValueError("Unable to resolve crawl target hostname.") from exc

    if not addr_infos:
        raise ValueError("Unable to resolve crawl target hostname.")

    pinned_ip: str | None = None
    for _family, _type, _proto, _canonname, sockaddr in addr_infos:
        ip_str = sockaddr[0]
        try:
            ip_obj = ipaddress.ip_address(ip_str)
        except ValueError as exc:
            raise ValueError("Crawl target resolved to an invalid IP address.") from exc

        if _is_disallowed_ip(ip_obj):
            raise ValueError("Crawl URL resolves to a disallowed IP range.")
        if pinned_ip is None:
            pinned_ip = str(ip_obj)

    if not pinned_ip:
        raise ValueError("Unable to resolve crawl target hostname.")

    return normalized, pinned_ip


def validate_crawl_url_core(url: str) -> str:
    """Validate a registrar crawl URL against SSRF and return the normalized URL."""
    normalized, _pinned_ip = validate_and_pin_crawl_url(url)
    return normalized


def _validate_safe_id(value: str, field_name: str) -> str:
    if not isinstance(value, str) or not _SAFE_ID_RE.fullmatch(value):
        raise ValueError(f"Invalid {field_name} format.")
    return value


def _resolve_child_path(base_dir: str, filename: str) -> str:
    real_base = os.path.realpath(base_dir)
    real_target = os.path.realpath(os.path.join(real_base, filename))
    if os.path.commonpath([real_base, real_target]) != real_base or real_target == real_base:
        raise ValueError("Resolved path escapes target directory.")
    return real_target


def update_local_task_status(task_id: str, state: str, progress: int, message: str, result: dict = None):
    """
    Saves the task state and progress details to a local JSON file
    under backend/data/tasks/{task_id}.json. Enables direct polling
    independent of Redis/Celery worker process presence.
    """
    safe_task_id = _validate_safe_id(task_id, "task_id")
    tasks_dir = os.path.join(os.path.dirname(os.path.abspath(__file__)), "data", "tasks")
    os.makedirs(tasks_dir, exist_ok=True)
    status_file = _resolve_child_path(tasks_dir, f"{safe_task_id}.json")
    
    payload = {
        "task_id": safe_task_id,
        "state": state,
        "progress": progress,
        "message": message
    }
    if result:
        payload["result"] = result
        
    with open(status_file, "w") as f:
        json.dump(payload, f, indent=2, ensure_ascii=False)

@celery_app.task(bind=True)
def crawl_and_parse_curriculum_task(self, url: str, association_id: str):
    """
    Celery task that executes Scrapy to crawl curriculum HTML pages,
    filters/prunes raw markup, calls Gemini LLM parser with google-genai,
    saves the parsed output, and updates progress states dynamically.
    """
    task_id = self.request.id if self.request else "local_task"
    run_pipeline(task_id, url, association_id, celery_task=self)

def run_pipeline(task_id: str, url: str, association_id: str, celery_task=None):
    """
    Core pipeline logic shared between Celery tasks and direct FastAPI BackgroundTasks.
    """
    safe_task_id = _validate_safe_id(task_id, "task_id")
    safe_association_id = _validate_safe_id(association_id, "association_id")
    validated_url, pinned_ip = validate_and_pin_crawl_url(url)

    current_dir = os.path.dirname(os.path.abspath(__file__))

    # 1. Update State: CONNECTED (Spider starting)
    msg = "Connecting to university registrar page..."
    update_local_task_status(safe_task_id, "CONNECTED", 20, msg)
    if celery_task:
        celery_task.update_state(state="CONNECTED", meta={"progress": 20, "message": msg})

    # Output file paths
    crawls_dir = os.path.join(current_dir, "data", "crawls")
    os.makedirs(crawls_dir, exist_ok=True)
    crawl_output = _resolve_child_path(crawls_dir, f"{safe_task_id}.json")

    # Run Scrapy spider as an isolated subprocess
    spider_script = os.path.join(current_dir, "spiders", "catalog_spider.py")
    scrapy_cmd = [
        "python3", "-m", "scrapy", "runspider", spider_script,
        "-a", f"start_url={validated_url}",
        "-a", f"pinned_ip={pinned_ip}",
        "-O", crawl_output,
    ]

    # Build minimal allowlisted env so secrets (DATABASE_URL, GEMINI_API_KEY, etc.) never leak to Scrapy
    venv_bin = os.path.join(current_dir, "venv", "bin")
    raw_path = os.environ.get("PATH", "/usr/local/bin:/usr/bin:/bin")
    env = {
        "PATH": f"{venv_bin}:{raw_path}",
    }
    for key in ("HOME", "LANG", "LC_ALL", "PYTHONPATH", "VIRTUAL_ENV", "SSL_CERT_FILE", "REQUESTS_CA_BUNDLE"):
        if key in os.environ:
            env[key] = os.environ[key]

    try:
        # Run Scrapy spider with 60 second timeout
        result = subprocess.run(scrapy_cmd, env=env, capture_output=True, text=True, timeout=60)
        if result.returncode != 0:
            logger.error(
                "Scrapy crawl failed for task_id=%s (exit=%s): %s",
                safe_task_id,
                result.returncode,
                result.stderr or result.stdout,
            )
            error_msg = "Catalog crawl failed while fetching registrar page."
            update_local_task_status(safe_task_id, "FAILED", 100, error_msg)
            return {"status": "FAILED", "error": error_msg}
    except subprocess.TimeoutExpired:
        logger.error("Scrapy crawl timed out for task_id=%s", safe_task_id)
        error_msg = "Catalog crawl timed out after 60 seconds."
        update_local_task_status(safe_task_id, "FAILED", 100, error_msg)
        return {"status": "FAILED", "error": error_msg}
    except Exception:
        logger.exception("Failed to execute Scrapy spider for task_id=%s", safe_task_id)
        error_msg = "Failed to execute catalog crawler."
        update_local_task_status(safe_task_id, "FAILED", 100, error_msg)
        return {"status": "FAILED", "error": error_msg}

    # Verify if crawled content was written
    if not os.path.exists(crawl_output) or os.path.getsize(crawl_output) == 0:
        error_msg = "No HTML content could be scraped from the registrar page."
        update_local_task_status(safe_task_id, "FAILED", 100, error_msg)
        return {"status": "FAILED", "error": error_msg}

    # 2. Update State: PARSING (BeautifulSoup DOM-pruning)
    msg = "Parsing scraped HTML and pruning noisy elements (scripts, styles, navigations)..."
    update_local_task_status(safe_task_id, "PARSING", 50, msg)
    if celery_task:
        celery_task.update_state(state="PARSING", meta={"progress": 50, "message": msg})

    try:
        with open(crawl_output, "r") as f:
            scraped_records = json.load(f)
    except Exception:
        logger.exception("Failed to read Scrapy output file for task_id=%s", safe_task_id)
        error_msg = "Failed to read crawled catalog content."
        update_local_task_status(safe_task_id, "FAILED", 100, error_msg)
        return {"status": "FAILED", "error": error_msg}

    # Combine HTML fields across crawled pages
    raw_html_body = ""
    for record in scraped_records:
        raw_html_body += record.get("html", "") + "\n\n"

    # Execute BeautifulSoup pruning to extract semantic text
    clean_text = prune_html(raw_html_body)
    if not clean_text:
        error_msg = "DOM pruning resulted in an empty text body. Unable to parse curriculum."
        update_local_task_status(safe_task_id, "FAILED", 100, error_msg)
        return {"status": "FAILED", "error": error_msg}

    # 3. Update State: GENERATING (Calling Gemini API)
    msg = "Calling Gemini LLM model (gemini-2.5-flash) to structure required courses and credits..."
    update_local_task_status(safe_task_id, "GENERATING", 80, msg)
    if celery_task:
        celery_task.update_state(state="GENERATING", meta={"progress": 80, "message": msg})

    try:
        curriculum_schema = parse_curriculum_text(clean_text)
    except Exception:
        logger.exception("Gemini API structural extraction failed for task_id=%s", safe_task_id)
        error_msg = "Curriculum structural extraction failed."
        update_local_task_status(safe_task_id, "FAILED", 100, error_msg)
        return {"status": "FAILED", "error": error_msg}

    # Convert schema to dict
    parsed_curriculum = curriculum_schema.model_dump()

    # 4. Save results to local JSON file
    curriculums_dir = os.path.join(current_dir, "data", "curriculums")
    os.makedirs(curriculums_dir, exist_ok=True)
    result_file = _resolve_child_path(curriculums_dir, f"{safe_association_id}.json")

    with open(result_file, "w") as f:
        json.dump(parsed_curriculum, f, indent=2, ensure_ascii=False)

    # Update the UniversityMajorAssociation record with the sourceUrl in the database
    try:
        from backend.matcher import get_connection
        conn = get_connection(register=False)
        try:
            with conn.cursor() as cur:
                cur.execute(
                    '''
                    UPDATE "UniversityMajorAssociation"
                    SET "sourceUrl" = %s
                    WHERE "id" = %s
                    ''',
                    (validated_url, safe_association_id)
                )
            conn.commit()
            logger.info("Saved sourceUrl for association ID=%s to the database.", safe_association_id)
        finally:
            conn.close()
    except Exception as db_err:
        logger.warning("Failed to update sourceUrl in database for association %s: %s", safe_association_id, db_err)

    # 5. Update State: COMPLETED
    success_msg = "Successfully parsed curriculum."
    update_local_task_status(safe_task_id, "COMPLETED", 100, success_msg, result=parsed_curriculum)
    if celery_task:
        celery_task.update_state(state="COMPLETED", meta={"progress": 100, "message": success_msg})

    return {
        "status": "COMPLETED",
        "association_id": safe_association_id,
        "result_file": result_file,
        "curriculum": parsed_curriculum
    }
