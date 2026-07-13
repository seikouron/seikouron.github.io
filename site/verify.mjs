// ---------------------------------------------------------------
//  公開前の関門（成功論）
//
//    node site/verify.mjs
//
//  ここを通らない記事は、絶対に公開させない。
//  GitHub Actions のビルドより前に走り、1本でも落ちたら公開を止める。
//
//  美容ブログ（e:\claude\site\verify.mjs）からの移植。
//  薬機法の関門を、景表法（学習・資格）の関門に差し替えている。
//  PubMed 照会（論文の実在・タイトル一致・撤回検出）などは未移植。
//  未移植の一覧は site/README.md にある。**黙って外したものは無い。**
//
//  検査するもの:
//    1. 景表法で明確にアウトな表現（合格の保証、最大級表現）が無いか
//    2. 「## 結論から言うと」「## 結論」の見出しが無いか（2番目の見出しに答えを書く）
//    3. 「証拠が無い」を「効果が無い」に変換していないか（Cochrane の型）
//    4. 記事の骨格（参考文献 / ここまでは言えません / 文字数 / 固有の一段）
//    5. 悩みタグが固定語彙の中にあるか
//    6. 商品（アフィリエイト）の説明が基準を持ち、NG表現を含まないか
// ---------------------------------------------------------------

import { readFileSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const SITE = dirname(fileURLToPath(import.meta.url));
const ROOT = dirname(SITE);

const meta = JSON.parse(readFileSync(join(SITE, 'articles.json'), 'utf8'));
const products = JSON.parse(readFileSync(join(SITE, 'products.json'), 'utf8'));

const failures = [];
const warnings = [];

// ---- 景表法・言い過ぎ: 書いた時点でアウトな表現 ----------------------------
//
// 効果の保証・最大級表現は、景品表示法（優良誤認）に触れる。
// 「合格率が◯ポイント高かったという試験結果があります」（事実の紹介）は書ける。
// 「必ず受かる」（保証）は書けない。docs/style-guide.md §4-1 と同じ線。

const FORBIDDEN_PATTERNS = [
  { re: /必ず(受か|合格でき|上が|身につ)/, label: '必ず受かる／必ず合格できる（効果の保証）' },
  { re: /誰でも/, label: '誰でも（断定・保証表現）' },
  { re: /絶対/, label: '絶対（断定表現）' },
  { re: /100[%％]/, label: '100%（断定表現）' },
  { re: /たった\d+日/, label: 'たった◯日（根拠のない効果の断定）' },
  { re: /偏差値が\d+(以上)?上がる/, label: '偏差値が◯上がる（保証表現）' },
  { re: /No\.?\s?1/i, label: 'No.1（最大級表現）' },
  { re: /最強/, label: '最強（最大級表現）' },
  { re: /\d+倍速で身につく/, label: '◯倍速で身につく（根拠のない断定）' },
];

const checkForbidden = (text, where) => {
  for (const { re, label } of FORBIDDEN_PATTERNS) {
    const m = text.match(re);
    if (m) failures.push(`${where}: 景表法・言い過ぎ表現が入っています → 「${m[0]}」（${label}）`);
  }
};

// ---- 悩みタグの検査 ---------------------------------------------------
//
// タグは「読者の言葉」だけ。「こちらの判定」をタグにしない。
// 「根拠なし」「被験者は大学生」をタグにした瞬間、
// それは記事への入口ではなく、糾弾リストの目次になる。
// ★ この語彙は site/build.mjs の TAG_VOCAB と揃えること。

{
  const TAG_VOCAB = [
    '暗記', '復習', '集中', '続かない', '資格', '英語', '試験直前', 'ノート',
  ];

  for (const a of meta) {
    if (!a.published) continue;
    for (const t of a.tags ?? []) {
      if (!TAG_VOCAB.includes(t)) {
        failures.push(
          `${a.slug}: タグ「${t}」は使えません。\n` +
            `      使えるのは読者の言葉だけです: ${TAG_VOCAB.join(' / ')}\n` +
            `      「根拠なし」「被験者は大学生」のような、こちらの判定をタグにすると、\n` +
            `      記事への入口ではなく、糾弾リストの目次になります。\n` +
            `      語を増やしたくなったら、勝手に足さずオーナーに聞くこと`
        );
      }
    }
  }
}

// ---- 商品（アフィリエイト）の検査 ---------------------------------
//
// 効果の保証を書いた瞬間、景表法（優良誤認）の問題になる。
// 商品説明にも記事本文と同じ検査をかける。

for (const [slug, entry] of Object.entries(products)) {
  if (slug.startsWith('_')) continue;
  for (const item of entry.items ?? []) {
    if (!item.url || !item.name) continue;

    checkForbidden(`${item.criterion ?? ''} ${item.name ?? ''}`, `${slug}: 商品「${item.name}」`);

    if (!item.criterion) {
      failures.push(
        `${slug}: 商品「${item.name}」に criterion（記事のどの基準に合うか）がありません。` +
          `基準なしで商品を並べるのは、このブログでは単なる宣伝です`
      );
    }
    if (!/^https?:\/\//.test(item.url)) {
      failures.push(`${slug}: 商品「${item.name}」の url が不正です`);
    }
  }
}

// ---- 記事を1本ずつ検査する ---------------------------------------

const articles = [];

for (const a of meta) {
  if (!a.published) continue;

  const path = join(ROOT, 'articles', `${a.slug}.md`);
  if (!existsSync(path)) {
    failures.push(`${a.slug}: 記事ファイルがありません（articles.json には published: true と書かれています）`);
    continue;
  }

  const text = readFileSync(path, 'utf8');
  articles.push({ ...a, text });

  const body = text.replace(/<!--[\s\S]*?-->/g, '');

  // --- 構造の検査 ---
  if (!/参考文献/.test(text)) {
    failures.push(`${a.slug}: 参考文献のセクションがありません`);
  }

  // 1. 「ここまでは言えません」——限界を書いていない記事は、このブログの記事ではない
  if (!/ここまでは言えません|ここまでは言えない/.test(body)) {
    failures.push(
      `${a.slug}: 「ここまでは言えません」のセクションがありません。` +
        `根拠の限界を書かない記事は、このブログの武器を捨てています`
    );
  }

  // 2. 独自の一段があるか（被験者は誰か / 資金提供元 / 出典が無いことの指摘）
  //    「この試験に参加したのは誰か」を1行書くのは、docs/style-guide.md §5 の義務。
  const SIGNATURE = [
    '被験者', '参加した', '大学生', '対象は',
    '資金', '利益相反', 'COI', 'スポンサー',
    '見つかりませんでした', '見つかりません', '確認できませんでした', '確認できていません',
    '根拠は見当たりません', '裏付けは', '出典', '再現',
  ];
  if (!SIGNATURE.some((s) => body.includes(s))) {
    failures.push(
      `${a.slug}: このブログ固有の一段（被験者は誰か・資金提供元・出典が無いことの指摘）が1つもありません。\n` +
        `      他所のまとめ記事と区別がつかない記事は、Google に価値なしと判定されます`
    );
  }

  // 3. 薄さの検出
  const chars = body.replace(/\s/g, '').length;
  if (chars < 2000) {
    failures.push(`${a.slug}: 本文が ${chars} 字しかありません（最低2,000字）`);
  }

  // --- 景表法の検査 ---
  checkForbidden(text, a.slug);

  // 記事の要約・タイトル（トップページに出る）も同じ検査にかける
  checkForbidden(`${a.title ?? ''} ${a.subtitle ?? ''} ${a.summary ?? ''}`, `${a.slug}（articles.json）`);
}

// ---- 答えの見出し -----------------------------------------------------
//
// 記事の2番目の見出しは、答えそのものであること。
//
// 「結論から言うと」は、答えを1文字も言っていません。読者は見出しを読んで、
// 本文を読むかどうかを決めます（docs/style-guide.md §5）。
//
// ★ ただし、答えを二値（ウソ／ホント）に丸めないこと。
//   うちが言えるのは「どこまで辿れて、どこから分からないか」だけです。
//   二値に丸めた瞬間、うちは「根拠が無いことを根拠に、逆へ断定する」側に回ります。

{
  const VAGUE = ['結論から言うと', '結論', 'まとめ', 'はじめに', 'この記事の結論', '答え'];
  const BINARY = ['ウソ？', 'ホント？', 'ウソかホント', '嘘か本当'];
  const SAYS_TOO_MUCH = ['効かない', '効果がない', '無意味', 'やめるべき', '避けるべき', '時間の無駄'];

  for (const a of articles) {
    const heads = [...a.text.matchAll(/^##\s+(.+)$/gm)].map((m) => m[1].trim());

    // 「## 結論から言うと」「## 結論」は、位置を問わず禁止
    for (const h of heads) {
      if (h === '結論' || h === '結論から言うと') {
        failures.push(
          `${a.slug}: 見出し「## ${h}」は禁止です。見出しに答えそのものを書いてください。\n` +
            `      例:「「忘却曲線」の原典の被験者は、著者本人1人でした」`
        );
      }
    }

    const second = heads[1];
    if (!second) continue; // 見出しが1つ以下の記事は、別の検査（文字数）で落ちる

    if (VAGUE.includes(second)) {
      failures.push(
        `${a.slug}: 2番目の見出しが「${second}」です。答えそのものを書いてください。\n` +
          `      読者は見出しを読んで、本文を読むかどうかを決めます。\n` +
          `      「結論から言うと」は、答えを1文字も言っていません。`
      );
    }

    for (const w of BINARY) {
      if (second.includes(w)) {
        failures.push(
          `${a.slug}: 2番目の見出しに「${w}」があります。答えを二値に丸めないでください。\n` +
            `      うちが言えるのは「どこまで辿れて、どこから分からないか」だけです。`
        );
      }
    }

    for (const w of SAYS_TOO_MUCH) {
      // 「『効かない』とは書けません」「『効果がない』とも言えません」のように、
      // **言い過ぎを断っている見出しは通す。**
      if (second.includes(w) && !/と[はも]|ではあり|わけでは/.test(second)) {
        failures.push(`${a.slug}: 2番目の見出しに「${w}」があります（言い過ぎ）\n      見出し: ${second}`);
      }
    }
  }
}

// ---- 「証拠が無い」と「効果が無い」を、混ぜていないか -------------------
//
// ★ うちの記事の大半は「ヒトで確かめた試験が見つかりませんでした」で終わります。
//   **つまり、うちの記事は全部、この地雷の上に立っています。**
//
// Cochrane Handbook の警告:
//   **"confuse 'no evidence of an effect' with 'evidence of no effect'"** —— これを混同するな。
//
// 確実性が最低のとき、Cochrane はこう書きます:
//   **"The evidence is very uncertain about the effect of X."**
//   主語が「X」から「the evidence」に入れ替わっています。
//   （方法論の一次情報: GRADE guidelines 26. J Clin Epidemiol. 2020;119:126-135. PMID 31711912）
//
// ★ ここで止めるのは「無かった」を「無い」に変換している文だけです。
//   「有意差はありませんでした」は事実の報告なので、通します。

{
  const ABSENCE_TO_NONEXISTENCE = [
    // 「効果はありません」「意味がありません」型の断定
    /効果[はが]ありません/,
    /意味[はが]ありません/,
    /(この|その)勉強法[はに]効果がない/,
    // 「効果がない」＋「分かった/示された/結論」の形。＝ 証拠の不在を、効果の不在に変換している
    /効果が(ない|無い)(こと|と)(が|は)?(分か|わか|示され|判明|結論|証明)/,
    /(効かない|効果がない|効果はない)(ことが|ことは)(分か|わか|示され|判明|証明)/,
    /(意味がない|無意味だ)(ことが|と)(分か|わか|示され|判明|結論)/,
    // 「根拠が無い」＝「効果が無い」と直結させる形
    /根拠が(ない|無い)(ので|から|ため)[^。]{0,12}(効かない|効果はない|意味がない)/,
  ];

  for (const a of articles) {
    for (const re of ABSENCE_TO_NONEXISTENCE) {
      const m = a.text.match(re);
      if (!m) continue;
      failures.push(
        `${a.slug}: 「証拠が無い」を「効果が無い」に変換しています\n` +
          `      該当: ${m[0]}\n` +
          `\n` +
          `      **"no evidence of an effect"（効果の証拠が無い）と\n` +
          `        "evidence of no effect"（効果が無いという証拠）は、別のことです。**\n` +
          `      前者しか持っていないのに後者を書くのは、Cochrane が "wrong" と明言している誤りです。\n` +
          `\n` +
          `      書けるのはここまでです:\n` +
          `        「この主張の出典を辿りましたが、ヒトで確かめた研究は見つかりませんでした」\n` +
          `        「効果があるともないとも、いまのデータでは言えません」\n` +
          `      （主語を「対象」から「証拠」に移すこと。対象を裁くのではなく、自分の知識の範囲を語る）`
      );
      break;
    }
  }
}

// ---- 結果 ---------------------------------------------------------

console.log('');

if (warnings.length) {
  console.log('--- 注意（公開は止めません） ---');
  warnings.forEach((w) => console.log(`  ・${w}`));
  console.log('');
}

if (failures.length) {
  console.error('=========================================');
  console.error(`  公開を中止します。${failures.length} 件の問題があります。`);
  console.error('=========================================');
  failures.forEach((f) => console.error(`\n  ✗ ${f}`));
  console.error('\n記事を直すまで、このサイトは公開されません。');
  process.exit(1);
}

console.log('=========================================');
console.log(`  検証を通過しました（記事 ${articles.length} 本）`);
console.log(`  景表法の禁止表現・結論見出し・「証拠が無い→効果が無い」変換は見つかりませんでした。`);
console.log('=========================================');
console.log('');
console.log('  ★ 論文の実在照会（PubMed 等）は未移植です。site/README.md の「未移植の関門」を参照。');
