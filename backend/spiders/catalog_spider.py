import ipaddress
import socket
import scrapy
from urllib.parse import urlparse


class CatalogSpider(scrapy.Spider):
    name = "catalog_spider"

    custom_settings = {
        "ROBOTSTXT_OBEY": False,
        "USER_AGENT": "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36",
        "LOG_LEVEL": "INFO",
        "REDIRECT_ENABLED": False,
        "DEPTH_LIMIT": 1,
        "CLOSESPIDER_PAGECOUNT": 20,
        "CLOSESPIDER_TIMEOUT": 60,
        "DOWNLOAD_MAXSIZE": 5 * 1024 * 1024,
        "DOWNLOAD_TIMEOUT": 15,
    }

    def __init__(self, start_url=None, pinned_ip=None, *args, **kwargs):
        super(CatalogSpider, self).__init__(*args, **kwargs)
        self.start_urls = []
        self.allowed_domains = []
        self.target_hostname = None
        self.pinned_ip = pinned_ip.strip() if isinstance(pinned_ip, str) and pinned_ip.strip() else None

        if start_url:
            parsed = urlparse(start_url.strip())
            if (
                parsed.scheme.lower() in ("http", "https")
                and parsed.hostname
                and not parsed.username
                and not parsed.password
            ):
                self.start_urls = [start_url.strip()]
                self.target_hostname = parsed.hostname
                self.allowed_domains = [parsed.hostname]
                if self.pinned_ip:
                    self._install_dns_pin(parsed.hostname, self.pinned_ip)

        # Track already scraped URLs to avoid duplication
        self.scraped_urls = set()

    @staticmethod
    def _install_dns_pin(target_hostname: str, pinned_ip: str) -> None:
        """Pin socket DNS resolution for `target_hostname` strictly to `pinned_ip` inside this spider subprocess."""
        ip_obj = ipaddress.ip_address(pinned_ip)
        family = socket.AF_INET6 if ip_obj.version == 6 else socket.AF_INET
        orig_getaddrinfo = socket.getaddrinfo
        target_lower = target_hostname.lower()

        def pinned_getaddrinfo(host, port, fam=0, type=0, proto=0, flags=0):
            if isinstance(host, str) and host.lower() == target_lower:
                sock_type = type or socket.SOCK_STREAM
                sock_proto = proto or socket.IPPROTO_TCP
                port_int = int(port) if port is not None else 0
                sockaddr = (pinned_ip, port_int, 0, 0) if family == socket.AF_INET6 else (pinned_ip, port_int)
                return [(family, sock_type, sock_proto, "", sockaddr)]
            return orig_getaddrinfo(host, port, fam, type, proto, flags)

        socket.getaddrinfo = pinned_getaddrinfo

    def parse(self, response):
        # Only parse HTML responses
        if not hasattr(response, "text"):
            return

        url = response.url
        if url in self.scraped_urls:
            return
        self.scraped_urls.add(url)

        self.logger.info(f"Crawled catalog page: {url}")

        # Yield the current page structure and content
        yield {
            "url": url,
            "title": response.xpath("//title/text()").get(default="").strip(),
            "html": response.text
        }

        # Find internal links that look like curriculum detail pages (up to depth 1)
        catalog_keywords = [
            "curriculum", "courses", "requirement", "program", "degree",
            "major", "catalog", "syllabus", "undergraduate"
        ]

        parsed_start = urlparse(response.url)
        for href in response.css("a::attr(href)").getall():
            absolute_url = response.urljoin(href)
            parsed_absolute = urlparse(absolute_url)

            # Keep on the same hostname, http/https only, without embedded credentials
            if (
                parsed_absolute.hostname == parsed_start.hostname
                and parsed_absolute.scheme in ("http", "https")
                and not parsed_absolute.username
                and not parsed_absolute.password
            ):
                path_lower = parsed_absolute.path.lower()
                if any(kw in path_lower for kw in catalog_keywords):
                    if absolute_url not in self.scraped_urls:
                        yield response.follow(absolute_url, callback=self.parse)
