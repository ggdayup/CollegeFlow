import { useEffect, useId, useRef } from 'react';
import { X, Check, ArrowRight, Users } from 'lucide-react';
import '../styles/modern-dialog.css';

interface PaywallModalProps {
  isOpen: boolean;
  onClose: () => void;
  onUpgrade: (plan: 'pro' | 'counselor') => void;
  onAskParent?: () => void;
  featureName?: string;
  triggerContext?: 'comparison' | 'roi' | 'prerequisite' | 'report' | 'student_limit';
  userRole?: string;
  userType?: string;
}

const ROLE_MESSAGES: Record<string, Record<string, string>> = {
  student: {
    title: 'Unlock {feature}',
    subtitle: 'Ask a parent to upgrade your workspace',
  },
  counselor: {
    title: 'Upgrade to serve more students',
    subtitle: 'Your students and families will benefit from these features',
  },
  default: {
    title: 'Unlock {feature}',
    subtitle: 'Upgrade your plan to access this feature',
  },
};

const CONTEXT_MESSAGES: Record<string, string> = {
  comparison: 'Create unlimited school comparisons',
  roi: 'View full 40-year ROI projections',
  prerequisite: 'Explore complete prerequisite pathways',
  report: 'Generate branded PDF reports',
  student_limit: 'Invite more students to your workspace',
};

export default function PaywallModal({
  isOpen, onClose, onUpgrade, onAskParent,
  featureName = 'this feature',
  triggerContext,
  userRole = 'student',
  userType = 'STUDENT',
}: PaywallModalProps) {
  const titleId = useId();
  const dialogRef = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;

    if (isOpen) {
      if (!dialog.open && typeof dialog.showModal === 'function') {
        dialog.showModal();
      }
    } else if (dialog.open) {
      dialog.close();
    }
  }, [isOpen]);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (typeof HTMLDialogElement === 'undefined' || 'closedBy' in HTMLDialogElement.prototype) {
      return;
    }

    const isOutside = (event: PointerEvent) => {
      const rect = dialog.getBoundingClientRect();
      return (
        event.clientX < rect.left ||
        event.clientX > rect.right ||
        event.clientY < rect.top ||
        event.clientY > rect.bottom
      );
    };

    let pressedOutside = false;
    const handlePointerDown = (event: PointerEvent) => {
      pressedOutside = isOutside(event);
    };
    const handlePointerUp = (event: PointerEvent) => {
      if (pressedOutside && isOutside(event) && dialog.open) {
        dialog.close();
      }
      pressedOutside = false;
    };

    dialog.addEventListener('pointerdown', handlePointerDown);
    dialog.addEventListener('pointerup', handlePointerUp);
    return () => {
      dialog.removeEventListener('pointerdown', handlePointerDown);
      dialog.removeEventListener('pointerup', handlePointerUp);
    };
  }, []);

  const handleDialogClose = () => {
    if (dialogRef.current) {
      dialogRef.current.returnValue = '';
    }
    if (isOpen) {
      onClose();
    }
  };

  const isStudent = userRole === 'FREE' && userType === 'STUDENT';
  const messageKey = isStudent ? 'student' : 'counselor';
  const messages = ROLE_MESSAGES[messageKey] || ROLE_MESSAGES.default;
  const title = messages.title.replace('{feature}', featureName);
  const contextHint = triggerContext ? CONTEXT_MESSAGES[triggerContext] : null;

  return (
    <dialog
      ref={dialogRef}
      className="cf-dialog print:hidden"
      aria-labelledby={titleId}
      onClose={handleDialogClose}
      {...({ closedby: 'any' } as Record<string, string>)}
    >
      {isOpen && (
        <div className="relative bg-white rounded-2xl w-full p-6 shadow-xl">
          <button
            type="button"
            onClick={onClose}
            aria-label="Close modal"
            className="absolute top-4 right-4 text-slate-400 hover:text-slate-600 cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>

          <h2 id={titleId} className="text-xl font-bold text-slate-900 mb-1">{title}</h2>
          {contextHint && <p className="text-sm text-indigo-600 font-medium mb-1">{contextHint}</p>}
          <p className="text-sm text-slate-500 mb-6">{messages.subtitle}</p>

          <div className="space-y-3 mb-6">
            {[
              { plan: 'Pro', price: '$19/mo', features: ['Unlimited comparisons', 'Branded PDF reports', 'Full ROI analysis'] },
              { plan: 'Counselor', price: '$49/mo', features: ['Up to 50 students', 'Branded reports', 'CRM dashboard', 'Priority support'] },
            ].map(tier => (
              <div key={tier.plan} className="border border-slate-200 rounded-xl p-4">
                <div className="flex justify-between items-center mb-2">
                  <span className="font-bold text-slate-900">{tier.plan}</span>
                  <span className="text-sm text-slate-500">{tier.price}</span>
                </div>
                <ul className="space-y-1">
                  {tier.features.map((f, i) => (
                    <li key={i} className="flex items-center gap-2 text-xs text-slate-600">
                      <Check className="w-3.5 h-3.5 text-emerald-600" /> {f}
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </div>

          <div className="flex gap-3">
            <button
              type="button"
              onClick={() => onUpgrade('pro')}
              className="flex-1 py-2.5 bg-blue-700 hover:bg-blue-600 text-white rounded-xl text-sm font-bold flex items-center justify-center gap-1 cursor-pointer"
            >
              Upgrade to Pro <ArrowRight className="w-4 h-4" />
            </button>
            {isStudent && onAskParent && (
              <button
                type="button"
                onClick={onAskParent}
                className="py-2.5 px-4 bg-purple-100 hover:bg-purple-200 text-purple-800 rounded-xl text-sm font-bold flex items-center gap-1.5 cursor-pointer"
              >
                <Users className="w-4 h-4" /> Ask Parent
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2.5 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-xl text-sm font-bold cursor-pointer"
            >
              Maybe Later
            </button>
          </div>
        </div>
      )}
    </dialog>
  );
}
