import type { Locale } from '@ams/shared';
import { assertNever } from '../../lib/exhaustive';

/**
 * 生成提示中的作答語言規則，兩個生成端（Anthropic、OpenAI）共用。
 *
 * 日文另加一條：問句是日文，不代表適用日本的法規。手冊載有特定地區的
 * 稅務與法定給付規定，模型看到日文問句時，很容易拿日本的制度（例如有給休暇的
 * 付與日數）來補充或對照——那正是拒答機制要擋下的「以他地規定作答」。
 */
export function answerLanguageRule(locale: Locale): string {
  switch (locale) {
    case 'zh-TW':
      return '答案必須使用繁體中文。';
    case 'en':
      return '答案必須使用English。';
    case 'ja':
      return (
        '答案必須使用日本語。問題以日文提出不代表適用日本的法規：' +
        '不得以日本的勞動法規或制度補充、比較或替換手冊的規定，手冊未寫的一律視為未涵蓋。' +
        // 段落是中文，模型會順手沿用「手冊」這個中文詞；介面上的說法是「ハンドブック」
        '答案中提到員工手冊時，一律稱為「ハンドブック」，不要使用中文的「手冊」。'
      );
    default:
      return assertNever(locale, 'locale');
  }
}
