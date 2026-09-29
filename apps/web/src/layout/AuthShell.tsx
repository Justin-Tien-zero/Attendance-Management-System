import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { LanguageSwitcher } from './LanguageSwitcher';

/** 這本簿子記的班別。與 work_schedules 的代碼一致，不是裝飾文字 */
const SHIFT_CODES = ['A', 'B', 'C', 'G', 'G1'] as const;

/**
 * 未登入頁面（登入、忘記密碼、重設密碼、強制改密碼）的外框。
 *
 * 一本闔上的簿子：左邊是油布封面與壓印的書名，右邊是翻開的第一頁。
 * 現場終端多半是這個畫面在待機，因此深色的那一半佔多數，夜間不刺眼。
 */
export function AuthShell({ title, children }: { title: string; children: ReactNode }) {
  const { t } = useTranslation();
  return (
    <div className="wb-auth">
      <aside className="wb-auth-cover wb-deck">
        <span className="wb-auth-mast">{t('app.name')}</span>
        <span className="wb-auth-rule" aria-hidden="true" />
        {/* 封底的班別行：這本簿子記的是哪幾更 */}
        <div className="wb-auth-shifts">
          {SHIFT_CODES.map((code) => (
            <span className="wb-auth-shift" key={code}>
              {code}
            </span>
          ))}
        </div>
      </aside>

      <main className="wb-auth-leaf">
        <div className="wb-auth-tools">
          <LanguageSwitcher />
        </div>
        <div className="wb-auth-form">
          <h1 className="wb-title">{title}</h1>
          {children}
        </div>
      </main>
    </div>
  );
}
