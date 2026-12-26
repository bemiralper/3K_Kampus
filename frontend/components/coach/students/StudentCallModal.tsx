'use client';

import { useState } from 'react';
import { Check, Copy, MessageCircle, Phone, User, Users } from 'lucide-react';
import CoachActionSheet from '@/components/coach/CoachActionSheet';
import { useCommunicationChat } from '@/components/communication/CommunicationChatProvider';

interface StudentCallModalProps {
  studentId: number;
  studentName: string;
  studentPhone?: string | null;
  studentWhatsappOk?: boolean;
  parentPhone?: string | null;
  parentId?: number;
  parentName?: string | null;
  onClose: () => void;
}

function normalizeTel(raw: string): string {
  return raw.replace(/\s+/g, '');
}

export default function StudentCallModal({
  studentId,
  studentName,
  studentPhone,
  studentWhatsappOk = true,
  parentPhone,
  parentId,
  parentName,
  onClose,
}: StudentCallModalProps) {
  const chat = useCommunicationChat();
  const [copied, setCopied] = useState<string | null>(null);

  const handleCopy = async (num: string) => {
    try {
      await navigator.clipboard.writeText(num);
      setCopied(num);
      window.setTimeout(() => setCopied((prev) => (prev === num ? null : prev)), 1800);
    } catch {
      /* pano erişimi kapalı */
    }
  };

  const openWa = (phone: string, isParent: boolean) => {
    onClose();
    if (chat?.openChat) {
      chat.openChat({
        phone,
        contactLabel: isParent ? `${studentName} velisi` : studentName,
        ogrenciId: studentId,
        veliId: isParent ? parentId : undefined,
      });
      return;
    }
    const digits = phone.replace(/\D/g, '').replace(/^0/, '90');
    window.open(`https://wa.me/${digits}`, '_blank', 'noopener,noreferrer');
  };

  const contacts = [
    parentPhone?.trim()
      ? {
          key: 'parent',
          role: parentName?.trim() ? `Veli · ${parentName.trim()}` : 'Veli Telefonu',
          phone: parentPhone.trim(),
          isParent: true,
          canWa: true,
        }
      : null,
    studentPhone?.trim()
      ? {
          key: 'student',
          role: 'Öğrenci Telefonu',
          phone: studentPhone.trim(),
          isParent: false,
          canWa: studentWhatsappOk,
        }
      : null,
  ].filter(Boolean) as Array<{
    key: string;
    role: string;
    phone: string;
    isParent: boolean;
    canWa: boolean;
  }>;

  return (
    <CoachActionSheet
      title="İletişime Geç"
      subtitle="Arama başlatın, numarayı kopyalayın veya WhatsApp sohbeti açın."
      studentName={studentName}
      icon={<Phone size={18} strokeWidth={2.1} />}
      onClose={onClose}
      footer={
        <button type="button" className="cam-btn-ghost" onClick={onClose}>
          Kapat
        </button>
      }
    >
      {contacts.length === 0 ? (
        <div className="cam-note">
          <Phone size={16} />
          <span>Bu öğrenci için kayıtlı veli veya öğrenci telefonu bulunamadı. Öğrenci 360 kartından bilgi ekleyebilirsiniz.</span>
        </div>
      ) : (
        <div className="cam-contact-list">
          {contacts.map((c) => (
            <div key={c.key} className="cam-contact-card">
              <div className="cam-contact-top">
                <div className={`cam-contact-badge${c.isParent ? '' : ' is-student'}`}>
                  {c.isParent ? <Users size={19} strokeWidth={2} /> : <User size={19} strokeWidth={2} />}
                </div>
                <div className="cam-contact-info">
                  <div className="cam-contact-role">{c.role}</div>
                  <div className="cam-contact-phone">{c.phone}</div>
                </div>
              </div>
              <div className="cam-contact-actions">
                <a href={`tel:${normalizeTel(c.phone)}`} className="cam-contact-act is-call">
                  <Phone size={14} strokeWidth={2.2} />
                  <span>Ara</span>
                </a>
                <button
                  type="button"
                  className="cam-contact-act"
                  onClick={() => void handleCopy(c.phone)}
                >
                  {copied === c.phone ? (
                    <>
                      <Check size={14} strokeWidth={2.2} />
                      <span>Kopyalandı</span>
                    </>
                  ) : (
                    <>
                      <Copy size={14} strokeWidth={2} />
                      <span>Kopyala</span>
                    </>
                  )}
                </button>
                {c.canWa && (
                  <button
                    type="button"
                    className="cam-contact-act is-wa"
                    onClick={() => openWa(c.phone, c.isParent)}
                  >
                    <MessageCircle size={14} strokeWidth={2.2} />
                    <span>WhatsApp</span>
                  </button>
                )}
              </div>
            </div>
          ))}
        </div>
      )}
    </CoachActionSheet>
  );
}
