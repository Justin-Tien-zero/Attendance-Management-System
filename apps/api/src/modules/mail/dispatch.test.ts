import { describe, expect, it, vi } from 'vitest';
import type { MailPort, OutgoingMail } from './mail-port';
import { dispatch } from './dispatch';

const mail = {
  to: 'someone@example.com',
  locale: 'zh-TW',
  template: 'deputy_invitation',
  data: {},
} as unknown as OutgoingMail;

describe('dispatch', () => {
  it('同步返回，不等待寄送完成', async () => {
    let resolveSend: (() => void) | null = null;
    const mailer: MailPort = {
      send: () =>
        new Promise<void>((resolve) => {
          resolveSend = resolve;
        }),
    };

    const order: string[] = [];
    dispatch(mailer, mail);
    order.push('dispatch 已返回');

    // 寄送尚未完成，但呼叫端早就繼續往下走了——這正是此函式存在的目的
    expect(order).toEqual(['dispatch 已返回']);
    expect(resolveSend).not.toBeNull();
    resolveSend!();
  });

  it('底層拋錯時不產生 unhandled rejection', async () => {
    const unhandled = vi.fn();
    process.on('unhandledRejection', unhandled);

    const mailer: MailPort = {
      send: () => Promise.reject(new Error('管道不通')),
    };
    dispatch(mailer, mail);

    // 讓 microtask 與 macrotask 都跑完，未被接住的 rejection 會在此之前觸發
    await new Promise((r) => setTimeout(r, 10));
    expect(unhandled).not.toHaveBeenCalled();

    process.off('unhandledRejection', unhandled);
  });
});
