import { HANDBOOK_QUESTION_MAX_LENGTH, type HandbookAnswer } from '@ams/shared';
import { useMutation, useQuery } from '@tanstack/react-query';
import { Button, Input } from 'antd';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { handbookApi } from '../../api/handbook';
import { describeError } from '../../lib/errors';
import { fmtDate } from '../../lib/format';

/**
 * 手冊查詢。
 *
 * 一問一答，不留對話紀錄：這不是聊天室，是查條文。版面因此只有三件事——
 * 問句、答案、依據的章節；依據放在答案之後而非之前，因為它是用來回頭核對的。
 */
export function HandbookPage() {
  const { t } = useTranslation(['handbook', 'common']);
  const [question, setQuestion] = useState('');
  const [answer, setAnswer] = useState<HandbookAnswer | null>(null);
  const [failure, setFailure] = useState<string | null>(null);

  const status = useQuery({ queryKey: ['handbook', 'status'], queryFn: handbookApi.status });

  const ask = useMutation({
    mutationFn: () => handbookApi.ask({ question: question.trim() }),
    onSuccess: (data) => {
      setAnswer(data);
      setFailure(null);
    },
    onError: (err) => {
      // 失敗訊息留在原地，不用飄過去的提示——使用者正在讀這一頁
      setAnswer(null);
      setFailure(describeError(t, err));
    },
  });

  const trimmed = question.trim();
  const tooLong = trimmed.length > HANDBOOK_QUESTION_MAX_LENGTH;
  const ready = status.data?.ready ?? false;
  const submittable = ready && trimmed.length > 0 && !tooLong && !ask.isPending;

  const submit = () => {
    if (submittable) ask.mutate();
  };

  return (
    <div className="wb-ask">
      <header className="wb-ask-mast">
        <h1 className="wb-title">{t('handbook:title')}</h1>
        <p className="wb-ask-lede wb-muted">{t('handbook:lede')}</p>
      </header>

      <hr className="wb-rule" />

      <section className="wb-ask-query">
        <label className="wb-colhead" htmlFor="handbook-question">
          {t('handbook:questionLabel')}
        </label>
        <Input.TextArea
          id="handbook-question"
          className="wb-ask-field"
          value={question}
          onChange={(e) => setQuestion(e.target.value)}
          placeholder={t('handbook:placeholder')}
          autoSize={{ minRows: 2, maxRows: 6 }}
          disabled={!ready}
          onPressEnter={(e) => {
            // Enter 送出、Shift+Enter 換行：查條文多半是一行問句
            if (!e.shiftKey) {
              e.preventDefault();
              submit();
            }
          }}
        />

        <div className="wb-ask-tools">
          <span className="wb-muted wb-ask-count" data-over={tooLong ? 'true' : undefined}>
            {t('handbook:lengthHint', {
              current: trimmed.length,
              max: HANDBOOK_QUESTION_MAX_LENGTH,
            })}
          </span>
          <Button type="primary" onClick={submit} disabled={!submittable} loading={ask.isPending}>
            {ask.isPending ? t('handbook:asking') : t('handbook:ask')}
          </Button>
        </div>
      </section>

      <hr className="wb-rule" />

      <section className="wb-ask-sheet" aria-live="polite">
        {!ready && status.isFetched && (
          <>
            <p className="wb-ask-note">{t('handbook:notReady')}</p>
            {/* 管理者才拿得到原因，因為只有他修得了——一個在部署平台，一個在本機 */}
            {status.data?.notReadyReason && (
              <p className="wb-ask-note wb-muted wb-ask-diagnosis">
                {t('handbook:notReadyReason.' + status.data.notReadyReason)}
              </p>
            )}
          </>
        )}
        {ready && failure && <p className="wb-ask-note wb-ask-note--alert">{failure}</p>}
        {ready && !failure && !answer && (
          <p className="wb-ask-note wb-muted">{t('handbook:empty')}</p>
        )}

        {answer && !failure && (
          <article className="wb-ask-answer" lang={answer.locale}>
            <h2 className="wb-colhead">
              {answer.grounded ? t('handbook:answerLabel') : t('handbook:notCovered')}
            </h2>
            <p className="wb-ask-body">{answer.answer}</p>

            {answer.grounded && answer.citations.length > 0 && (
              <>
                <hr className="wb-rule wb-ask-hairline" />
                <h3 className="wb-colhead">{t('handbook:sourcesLabel')}</h3>
                <ul className="wb-ask-sources">
                  {answer.citations.map((c) => (
                    <li key={`${c.chapter}/${c.section}`}>
                      <span className="wb-muted">{c.chapter}</span>
                      <span className="wb-ask-sep" aria-hidden="true">
                        ›
                      </span>
                      {c.section}
                    </li>
                  ))}
                </ul>
              </>
            )}

            {!answer.grounded && <p className="wb-muted">{t('handbook:notCoveredHint')}</p>}
          </article>
        )}
      </section>

      {/* 版本資訊放在頁尾的頁邊：它是出處的出處，不該與答案爭位置 */}
      {status.data?.corpus && (
        <footer className="wb-ask-imprint wb-muted">
          {t('handbook:corpus', {
            count: status.data.corpus.chunkCount,
            importedAt: fmtDate(status.data.corpus.importedAt),
          })}
        </footer>
      )}
    </div>
  );
}
