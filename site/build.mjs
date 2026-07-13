// ---------------------------------------------------------------
//  静的サイトジェネレータ（外部ライブラリ ゼロ）——「成功論」
//
//  美容ブログ（e:\claude\site\build.mjs）からの移植。
//  読む : site/config.json, site/articles.json, articles/<slug>.md
//  作る : site/dist/  （そのままアップロードできる完成品のサイト）
//
//  使い方: node site/build.mjs
//
//  このスクリプトは Windows でも、GitHub Actions の Linux サーバー上でも
//  まったく同じように動きます。だから「push すれば自動で公開」ができます。
//
//  ★ ビルドのロジックはこのファイル1本だけ。2箇所に書かないこと。
// ---------------------------------------------------------------

import { readFileSync, writeFileSync, mkdirSync, rmSync, cpSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { FIGURES } from './figures.mjs';

const SITE = dirname(fileURLToPath(import.meta.url));
const ROOT = dirname(SITE);
const DIST = join(SITE, 'dist');

const read = (p) => readFileSync(p, 'utf8');

function write(p, content) {
  mkdirSync(dirname(p), { recursive: true });
  writeFileSync(p, content, 'utf8');
}

const escapeHtml = (s = '') =>
  String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

const escapeAttr = (s = '') => escapeHtml(s).replace(/"/g, '&quot;');

// ---- インライン記法: `code` [text](url) **bold** *em* -----------

function inline(text) {
  let t = escapeHtml(text);
  t = t.replace(/`([^`]+)`/g, '<code>$1</code>');
  t = t.replace(/\[([^\]]+)\]\(([^)]+)\)/g, '<a href="$2">$1</a>');
  t = t.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
  t = t.replace(/(?<![*\w])\*([^*\s][^*]*)\*(?!\*)/g, '<em>$1</em>');
  return t;
}

// ---- ブロック記法 ----------------------------------------------

function markdownToHtml(md) {
  md = md.replace(/<!--[\s\S]*?-->/g, ''); // 冒頭のタイトル案コメントを落とす

  const out = [];
  let para = [];
  let list = [];
  let quote = [];
  let table = [];
  let listType = 'ul';

  const flushPara = () => {
    if (para.length) { out.push(`<p>${para.join('<br>')}</p>`); para = []; }
  };
  const flushList = () => {
    if (list.length) {
      out.push(`<${listType}>`);
      list.forEach((i) => out.push(`  <li>${i}</li>`));
      out.push(`</${listType}>`);
      list = [];
    }
  };
  const flushQuote = () => {
    if (quote.length) {
      out.push('<blockquote>');
      quote.forEach((q) => out.push(`  <p>${q}</p>`));
      out.push('</blockquote>');
      quote = [];
    }
  };
  const flushTable = () => {
    if (table.length) {
      out.push('<div class="table-scroll"><table>');
      out.push('<thead><tr>');
      table[0].forEach((c) => out.push(`  <th>${c}</th>`));
      out.push('</tr></thead>');
      if (table.length > 1) {
        out.push('<tbody>');
        for (let r = 1; r < table.length; r++) {
          out.push('<tr>');
          table[r].forEach((c) => out.push(`  <td>${c}</td>`));
          out.push('</tr>');
        }
        out.push('</tbody>');
      }
      out.push('</table></div>');
      table = [];
    }
  };
  const flushAll = () => { flushPara(); flushList(); flushQuote(); flushTable(); };

  for (const raw of md.split(/\r?\n/)) {
    const line = raw.replace(/\s+$/, '');

    if (/^\s*$/.test(line)) { flushAll(); continue; }

    // 図版:  ::figure:forgetting-curve::
    const fig = line.match(/^::figure:([a-z0-9-]+)::$/);
    if (fig) {
      flushAll();
      const svg = FIGURES[fig[1]];
      if (svg) {
        out.push(svg);
      } else {
        console.error(`  !! 図版が見つかりません: ${fig[1]}（site/figures.mjs に定義してください）`);
        process.exitCode = 1;
      }
      continue;
    }

    // 表
    if (/^\s*\|.*\|\s*$/.test(line)) {
      flushPara(); flushList(); flushQuote();
      const cells = line.trim().replace(/^\||\|$/g, '').split('|');
      const isSeparator = cells.every((c) => /^:?-{2,}:?$/.test(c.trim()));
      if (!isSeparator) table.push(cells.map((c) => inline(c.trim())));
      continue;
    }
    flushTable();

    // 区切り線
    if (/^\s*---+\s*$/.test(line)) { flushAll(); out.push('<hr>'); continue; }

    // 見出し
    let m;
    if ((m = line.match(/^###\s+(.*)$/))) { flushAll(); out.push(`<h3>${inline(m[1])}</h3>`); continue; }
    if ((m = line.match(/^##\s+(.*)$/)))  { flushAll(); out.push(`<h2>${inline(m[1])}</h2>`); continue; }
    if ((m = line.match(/^#\s+(.*)$/)))   { flushAll(); out.push(`<h2>${inline(m[1])}</h2>`); continue; }

    // 引用
    if ((m = line.match(/^>\s?(.*)$/))) {
      flushPara(); flushList();
      quote.push(inline(m[1]));
      continue;
    }
    flushQuote();

    // 番号付きリスト
    if ((m = line.match(/^\s*\d+\.\s+(.*)$/))) {
      flushPara();
      if (listType !== 'ol') { flushList(); listType = 'ol'; }
      list.push(inline(m[1]));
      continue;
    }

    // 箇条書き
    if ((m = line.match(/^\s*[-*]\s+(.*)$/))) {
      flushPara();
      if (listType !== 'ul') { flushList(); listType = 'ul'; }
      list.push(inline(m[1]));
      continue;
    }

    flushList();
    para.push(inline(line));
  }

  flushAll();
  return out.join('\n');
}

// ---- 設定・テンプレートを読む -----------------------------------

const cfg = JSON.parse(read(join(SITE, 'config.json')));
const meta = JSON.parse(read(join(SITE, 'articles.json')));
const products = JSON.parse(read(join(SITE, 'products.json')));

// ---- 関連商品（アフィリエイト） --------------------------------------
//
// url が空の商品は出さない（押しても何も起きないリンクは信用を落とす）。
// 商品を1つでも出す記事には、PR表記が自動で付く。
// これは景品表示法（ステマ規制）の義務なので、外せない仕組みにしてある。
// ★ url を入れるのはオーナーだけ。エージェントは器（criterion）まで。

const itemsFor = (slug) =>
  (products[slug]?.items ?? []).filter((i) => i.url && i.name);

const prBanner = (slug) =>
  itemsFor(slug).length
    ? `<p class="pr-banner">この記事は広告（アフィリエイトリンク）を含みます。</p>`
    : '';

const productBlock = (slug) => {
  const items = itemsFor(slug);
  if (!items.length) return '';

  const rows = items
    .map(
      (i) => `    <li class="prod">
      <a class="prod-name" href="${escapeAttr(i.url)}" target="_blank" rel="sponsored nofollow noopener">${escapeHtml(i.name)}</a>
      <span class="prod-criterion">${escapeHtml(i.criterion)}</span>
    </li>`
    )
    .join('\n');

  return `<aside class="products">
  <p class="products-title">この記事の基準に合うもの</p>
  <p class="products-lead">下は<strong>広告リンク</strong>です。ここから購入されると、このブログに収益が入ります。<strong>合格や成績を保証するものではありません。</strong>記事で示した「選び方の基準」に合うかどうかだけを書いています。</p>
  <ul class="products-list">
${rows}
  </ul>
</aside>`;
};

const tpl = {
  layout:  read(join(SITE, 'templates', 'layout.html')),
  home:    read(join(SITE, 'templates', 'home.html')),
  card:    read(join(SITE, 'templates', 'card.html')),
  article: read(join(SITE, 'templates', 'article.html')),
  about:   read(join(SITE, 'templates', 'about.html')),
  privacy: read(join(SITE, 'templates', 'privacy.html')),
  contact: read(join(SITE, 'templates', 'contact.html')),
  membership: read(join(SITE, 'templates', 'membership.html')),
  tokushoho: read(join(SITE, 'templates', 'tokushoho.html')),
  cta:     read(join(SITE, 'templates', 'cta.html')),
};

// カテゴリ名 → URL に使える名前。
// 記事ループでもカテゴリページでも使うので、先に定義しておく。
const catSlug = (name) =>
  ({ '学習法': 'gakushu', '記憶': 'kioku', '資格': 'shikaku', 'お金': 'okane', '習慣': 'shukan' }[name] ??
    encodeURIComponent(name));

// ---- 目次 -------------------------------------------------------------
//
// 記事は3,000〜6,000字ある。目次が無いと、読者はどこに何があるか分からない。
// 見出し（h2）から自動で作る。記事が自動生成されても、目次は自動で付く。

const slugifyHeading = (text, i) =>
  'h-' +
  (text
    .replace(/<[^>]+>/g, '')
    .replace(/[^0-9A-Za-z぀-ヿ一-龯]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40) || String(i));

// 本文の h2 に id を振り、目次を組み立てる
const withToc = (bodyHtml) => {
  const items = [];
  let i = 0;

  const body = bodyHtml.replace(/<h2>([\s\S]*?)<\/h2>/g, (_, inner) => {
    i++;
    const id = slugifyHeading(inner, i);
    const label = inner.replace(/<[^>]+>/g, '');
    items.push({ id, label });
    return `<h2 id="${id}">${inner}</h2>`;
  });

  // 見出しが少ない記事に目次は要らない
  if (items.length < 4) return { body, toc: '' };

  const toc = `<nav class="toc" aria-label="目次">
  <p class="toc-title">この記事の中身</p>
  <ol class="toc-list">
${items.map((it) => `    <li><a href="#${it.id}">${escapeHtml(it.label)}</a></li>`).join('\n')}
  </ol>
</nav>`;

  return { body, toc };
};

// ---- 関連記事 ---------------------------------------------------------
//
// 記事は自動で増えるので、関連記事も自動で選ぶ。
// 同じカテゴリを優先し、足りなければ新しい順で埋める。
// 「読者が次に読むもの」を用意しないと、1記事読んで帰ってしまう。

const relatedFor = (slug, all) => {
  const me = all.find((a) => a.slug === slug);
  if (!me) return [];

  const others = all.filter((a) => a.slug !== slug);
  const sameCat = others.filter((a) => a.category === me.category);
  const rest = others.filter((a) => a.category !== me.category);

  // 同じカテゴリを先に、そのあと新しい順
  const byDate = (a, b) => (a.date < b.date ? 1 : -1);
  return [...sameCat.sort(byDate), ...rest.sort(byDate)].slice(0, 3);
};

const relatedBlock = (slug, all) => {
  const items = relatedFor(slug, all);
  if (!items.length) return '';

  const rows = items
    .map(
      (a) => `    <li class="rel">
      <a class="rel-link" href="../articles/${a.slug}.html">
        <span class="rel-cat">${escapeHtml(a.category)}</span>
        <span class="rel-title">${escapeHtml(a.title)}</span>
        <span class="rel-sub">${escapeHtml(a.subtitle ?? '')}</span>
      </a>
    </li>`
    )
    .join('\n');

  return `<aside class="related">
  <p class="related-title">この記事のあとに読むなら</p>
  <ul class="related-list">
${rows}
  </ul>
</aside>`;
};

// ---- 本（Kindle） -----------------------------------------------------
//
// 巻は site/books.json（台帳）に並んでいる。
// Amazon のURLが入っている巻だけを出す。空の巻は、まだ発売されていないので出さない。
// 「記事は無料で読める」ことを紹介文に必ず書く。隠して売らない。
// ★ amazonUrl を入れるのはオーナーだけ。

const ledger = JSON.parse(read(join(SITE, 'books.json')));
const onSale = (ledger.volumes ?? []).filter((v) => v.amazonUrl);
const bookDefaults = ledger.defaults ?? {};

const bookBlock = () =>
  onSale.length === 0
    ? ''
    : `<aside class="bookbox">
  <p class="bookbox-label">本になりました</p>
${onSale
  .map((v) => {
    const price = v.price ?? bookDefaults.price ?? '';
    return `  <p class="bookbox-title">${escapeHtml(v.title)}</p>
  <p class="bookbox-sub">${escapeHtml(v.subtitle ?? '')}</p>
  <p class="bookbox-action"><a class="bookbox-button" href="${escapeAttr(v.amazonUrl)}" target="_blank" rel="noopener">Kindle で読む（${escapeHtml(price)}）</a></p>`;
  })
  .join('\n')}
  <p class="bookbox-note"><strong>本に収めた記事は、すべてこのサイトで無料で読めます。</strong>それでも本にしたのは、まとめて読みたい方のためと、この検証を続けるための費用にするためです。無料で読める場所があることを、隠さずに書いておきます。</p>
</aside>`;

if (onSale.length === 0) {
  console.log('  -- 本の紹介は非表示（site/books.json に amazonUrl の入った巻がありません）');
} else {
  console.log(`  -- 本の紹介: ${onSale.length} 冊`);
}

// ---- メンバーシップ（支援型） ----------------------------------------
//
// Stripe の支払いリンクが1つも入っていなければ、ページも導線も出さない。
// 「メンバーになる」を押しても何も起きない状態が、いちばん信用を落とす。
//
// ★ 本名と連絡先は、公開リポジトリに置かない。
//   手元は auto/.env、GitHub Actions は Secrets から渡す（MEMBER_TOKEN と同じ扱い）。

const secret = (name) => {
  if (process.env[name]) return process.env[name].trim();
  const envFile = join(ROOT, 'auto', '.env');
  if (!existsSync(envFile)) return '';
  const m = read(envFile).match(new RegExp(`^\\s*${name}\\s*=\\s*(.+)$`, 'm'));
  return m ? m[1].trim().replace(/^["']|["']$/g, '') : '';
};

const mem = cfg.membership ?? {};
mem.legalName = mem.legalName || secret('MEMBER_LEGAL_NAME');
mem.contactEmail = mem.contactEmail || secret('MEMBER_CONTACT_EMAIL');

const memPlans = (mem.plans ?? []).filter((p) => p.url);
const memOn = memPlans.length > 0 && Boolean(mem.legalName) && Boolean(mem.contactEmail);

if ((mem.plans ?? []).some((p) => p.url) && !memOn) {
  console.error(
    '  !! メンバーシップは出しません: legalName（本名）と contactEmail が必要です（特定商取引法）'
  );
  process.exitCode = 1;
}

const membershipPlansHtml = () => {
  if (!memPlans.length) return '';
  const cards = memPlans
    .map(
      (p) => `    <li class="plan">
      <span class="plan-name">${escapeHtml(p.name)}</span>
      <span class="plan-price">月額 ${Number(p.price).toLocaleString('ja-JP')}円</span>
      <span class="plan-note">${escapeHtml(p.note ?? '')}</span>
      <a class="plan-button" href="${escapeAttr(p.url)}" target="_blank" rel="noopener">メンバーになる</a>
    </li>`
    )
    .join('\n');
  return `<h2>プラン</h2>

<ul class="plans">
${cards}
</ul>

<p class="plans-note">お支払いは Stripe（決済代行）を通して行われます。カード情報がこのブログに渡ることはありません。いつでも解約できます。</p>`;
};

// ---- 広告 ---------------------------------------------------------
//
// adsenseClientId が空のあいだは、広告タグも Cookie の開示文も一切出ない。
// 「審査に通す → 管理画面でブロック設定を全部済ませる → ここにIDを入れる」
// この順番を守ること。逆にすると、検証した業界の広告が検証記事の横に出る。
// ★ ID を入れる・showAdUnits を true にするのはオーナーだけ。

const ads = cfg.ads ?? {};

// ①審査用のコード。<head> に入る。これだけでは広告は出ない。
const adsCodeOn = Boolean(ads.adsenseClientId);

// ②実際の広告枠。ブロック設定を済ませてから true にする。
const adUnitsOn = adsCodeOn && ads.showAdUnits === true;

const adsenseHead = adsCodeOn
  ? `<script async src="https://pagead2.googlesyndication.com/pagead/js/adsbygoogle.js?client=${ads.adsenseClientId}" crossorigin="anonymous"></script>`
  : '';

// 記事末尾にだけ置く。本文に差し込む「自動広告」は使わない。
const adSlot = () =>
  adUnitsOn
    ? `<aside class="adbox">
  <p class="adbox-label">広告</p>
  <ins class="adsbygoogle" style="display:block" data-ad-client="${ads.adsenseClientId}" data-ad-format="auto" data-full-width-responsive="true"></ins>
  <script>(adsbygoogle = window.adsbygoogle || []).push({});</script>
</aside>`
    : '';

// プライバシーポリシーの開示文。
// 広告枠がまだ無くても、審査用コードを置いた時点で Cookie は使われる。
// だから adUnitsOn ではなく adsCodeOn で判定する（開示は早いほうに倒す）。
const adsDisclosure = adsCodeOn
  ? `<h2>広告について</h2>

<p>このサイトは、第三者配信の広告サービス <strong>Google AdSense</strong> を利用しています。</p>

<p>Google などの第三者配信事業者は、<strong>Cookie を使用して</strong>、ユーザーがこのサイトや他のサイトに過去にアクセスした際の情報に基づいて広告を配信します。</p>

<p>Google が広告 Cookie を使用することにより、ユーザーは <a href="https://adssettings.google.com/" target="_blank" rel="noopener">広告設定</a> でパーソナライズ広告を無効にできます。また <a href="https://www.aboutads.info/choices/" target="_blank" rel="noopener">www.aboutads.info</a> から、第三者配信事業者の Cookie を無効にすることもできます。</p>

<p><strong>なお、このサイトでは教材・資格スクール・情報商材・金融商品の広告カテゴリをブロックしています。</strong> 検証している業界の広告を、その検証記事の横に出さないためです。</p>`
  : `<p>広告配信事業者による Cookie（Google AdSense 等）は、現在このサイトでは使用していません。</p>`;

const baseUrl = cfg.baseUrl.replace(/\/+$/, '');

// 質問箱。フォームのURLが設定されていなければ、枠ごと出さない。
// 押しても何も起きないボタンを置くのが、いちばん信用を落とす。
const ctaFor = (rootPath) => {
  if (!cfg.askUrl) return '';
  return tpl.cta.split('{{ASK_URL}}').join(cfg.askUrl).split('{{ROOT}}').join(rootPath);
};

if (!cfg.askUrl) {
  console.log('  -- 質問箱は非表示（site/config.json の askUrl が空です）');
}

// Cloudflare Web Analytics。Cookie を使わないので同意バナーが要らない。
const analytics = cfg.analyticsToken
  ? `<script defer src="https://static.cloudflareinsights.com/beacon.min.js" data-cf-beacon='{"token": "${cfg.analyticsToken}"}'></script>`
  : '';

const fill = (tplText, vars) =>
  Object.entries(vars).reduce(
    (acc, [k, v]) => acc.split(`{{${k}}}`).join(v ?? ''),
    tplText
  );

// X やはてブに貼ったときのリンクカードの画像。
// 画像は site/assets/ogp/ に置いたものだけを使う（無ければカードは画像なしになる）。
const ogImage = (slug) => {
  const file = slug
    ? existsSync(join(SITE, 'assets', 'ogp', `${slug}.jpg`))
      ? `${baseUrl}/assets/ogp/${slug}.jpg`
      : ''
    : '';
  if (!file) return '';
  return `<meta property="og:image" content="${escapeAttr(file)}">
<meta property="og:image:width" content="1200">
<meta property="og:image:height" content="630">`;
};

// 構造化データ。Google に「誰がいつ書いた記事で、何を根拠にしているか」を機械可読で渡す。
// このブログの武器は出典なので、それを検索エンジンにも伝わる形にしておく。
const jsonLd = (a) => {
  if (!a) return '';
  const data = {
    '@context': 'https://schema.org',
    '@type': 'Article',
    headline: a.title,
    description: a.summary,
    datePublished: a.date,
    dateModified: a.date,
    inLanguage: 'ja',
    mainEntityOfPage: { '@type': 'WebPage', '@id': `${baseUrl}/articles/${a.slug}.html` },
    author: { '@type': 'Organization', name: cfg.title, url: `${baseUrl}/` },
    publisher: { '@type': 'Organization', name: cfg.title, url: `${baseUrl}/` },
    isAccessibleForFree: true,
  };
  if (existsSync(join(SITE, 'assets', 'ogp', `${a.slug}.jpg`))) {
    data.image = `${baseUrl}/assets/ogp/${a.slug}.jpg`;
  }
  return `<script type="application/ld+json">${JSON.stringify(data)}</script>`;
};

const renderPage = ({ content, headTitle, metaDesc, canonical, ogType, rootPath, ogSlug, article, noindex }) =>
  fill(tpl.layout, {
    // ★ 指定が無いと、Google は画像を小さくしか出しません（Discover にも載りません）。
    //   max-snippet:-1 は、説明文の長さの制限を外す指定（「ここまでは言えません」が切られないように）。
    ROBOTS: noindex
      ? '\n<meta name="robots" content="noindex, nofollow">'
      : '\n<meta name="robots" content="index, follow, max-image-preview:large, max-snippet:-1, max-video-preview:-1">',
    GOOGLE_VERIFY: cfg.googleSiteVerification
      ? `\n<meta name="google-site-verification" content="${escapeAttr(cfg.googleSiteVerification)}">`
      : '',
    OG_IMAGE: ogImage(ogSlug),
    JSONLD: jsonLd(article),
    CONTENT: content,
    HEAD_TITLE: escapeAttr(headTitle),
    META_DESC: escapeAttr(metaDesc),
    CANONICAL: escapeAttr(canonical),
    OG_TYPE: ogType,
    SITE_TITLE: escapeHtml(cfg.title),
    TAGLINE: escapeHtml(cfg.tagline),
    FOOTER_NOTE: escapeHtml(cfg.footerNote),
    YEAR: String(new Date().getFullYear()),
    ROOT: rootPath,
    ANALYTICS: analytics,
    ADSENSE: adsenseHead,
    NAV_MEMBERSHIP: memOn
      ? `      <a href="${rootPath}membership.html">メンバーシップ</a>`
      : '',
    // 同じ書き手が、他の場所にもいること。
    // ★ ただし、あちらに全文は置かないこと（同じ本文が2か所にあると、
    //   Google はどちらか一方しか出しません）。
    FOOTER_ELSEWHERE: [
      cfg.xUrl && `<a href="${escapeAttr(cfg.xUrl)}" target="_blank" rel="noopener me">X</a>`,
      cfg.noteUrl && `<a href="${escapeAttr(cfg.noteUrl)}" target="_blank" rel="noopener me">note</a>`,
      cfg.hatenaUrl && `<a href="${escapeAttr(cfg.hatenaUrl)}" target="_blank" rel="noopener me">はてなブログ</a>`,
    ].filter(Boolean).length
      ? `    <p class="footer-links footer-elsewhere">\n      <span class="elsewhere-label">ほかの場所</span>\n${[
          cfg.xUrl && `      <a href="${escapeAttr(cfg.xUrl)}" target="_blank" rel="noopener me">X</a>`,
          cfg.noteUrl && `      <a href="${escapeAttr(cfg.noteUrl)}" target="_blank" rel="noopener me">note</a>`,
          cfg.hatenaUrl && `      <a href="${escapeAttr(cfg.hatenaUrl)}" target="_blank" rel="noopener me">はてなブログ</a>`,
        ]
          .filter(Boolean)
          .join('\n')}\n    </p>`
      : '',
    FOOTER_MEMBERSHIP: memOn
      ? `      <a href="${rootPath}membership.html">メンバーシップ</a>\n      <a href="${rootPath}tokushoho.html">特定商取引法に基づく表記</a>`
      : '',
  });

// ---- 連載 -----------------------------------------------------------------
//
// 単発の記事より、連載の1回のほうが読まれます（美容ブログで実証済み）。
//
// ★ 新しいページは1枚も作りません。
//   タイトルに【連載名 vol.N】を付け、記事の末尾に兄弟回へのリンクを出すだけです。
//
//   **連載の一覧ページを作らないこと。** それは「表」であり、却下済みの形です。

const seriesMap = new Map();
for (const a of meta.filter((m) => m.published && m.series)) {
  if (!seriesMap.has(a.series)) seriesMap.set(a.series, []);
  seriesMap.get(a.series).push(a);
}
for (const list of seriesMap.values()) list.sort((a, b) => (a.vol ?? 0) - (b.vol ?? 0));

const seriesLabel = (a) => (a.series && a.vol ? `【${a.series} vol.${a.vol}】` : '');

const seriesBlock = (a) => {
  if (!a.series || !seriesMap.has(a.series)) return '';
  const sibs = seriesMap.get(a.series).filter((s) => s.slug !== a.slug);
  if (!sibs.length) return '';

  return `<aside class="series">
  <p class="series-title">連載「${escapeHtml(a.series)}」の、ほかの回</p>
  <ul class="series-list">
${sibs
  .map(
    (s) =>
      `    <li><a href="${s.slug}.html"><span class="series-vol">vol.${s.vol}</span>${escapeHtml(s.title)}</a></li>`
  )
  .join('\n')}
  </ul>
</aside>`;
};

// ---- 本文中の内部リンク（機械が貼る） --------------------------------------
//
// ★ 危ないのは「リンクを増やしたくて、無関係な語に貼る」ことです。
//   それは読者のためではなく、検索エンジンのための細工になります。
//
//   だから、次の制約を機械で守ります。
//
//   1. **記事ごとに「呼び出す語」を明示する**（articles.json の linkTerms）。
//      自動で語を推測しない。推測すると必ず誤爆します
//   2. **1記事につき、初出の1回だけ。** 同じ語に何度も貼らない
//   3. **1記事あたり最大4本。** それ以上は、本文がリンクだらけになります
//   4. **見出し・既存のリンク・参考文献の中には貼らない**
//   5. 自分自身にはリンクしない

const linkTermMap = meta
  .filter((m) => m.published && m.linkTerms?.length)
  .flatMap((m) => m.linkTerms.map((t) => ({ term: t, slug: m.slug, title: m.title })))
  // 長い語から先に当てる（「分散学習」が「学習」に食われないように）
  .sort((a, b) => b.term.length - a.term.length);

const MAX_INBODY_LINKS = 4;

const addInternalLinks = (html, selfSlug) => {
  let placed = 0;
  const used = new Set();

  // 見出し（<h2>..</h2> など）・既存の <a>..</a> の中には入れない。
  // HTML を「触ってよい部分」と「触ってはいけない部分」に割って、前者だけを書き換える。
  const parts = html.split(/(<h[1-6][^>]*>[\s\S]*?<\/h[1-6]>|<a\b[\s\S]*?<\/a>|<figure[\s\S]*?<\/figure>)/);

  return parts
    .map((chunk, i) => {
      if (i % 2 === 1) return chunk; // 触ってはいけない部分
      if (placed >= MAX_INBODY_LINKS) return chunk;

      for (const { term, slug, title } of linkTermMap) {
        if (placed >= MAX_INBODY_LINKS) break;
        if (slug === selfSlug || used.has(slug)) continue;
        if (!chunk.includes(term)) continue;

        chunk = chunk.replace(
          term,
          `<a class="inlink" href="../articles/${slug}.html" title="${escapeAttr(title)}">${term}</a>`
        );
        used.add(slug);
        placed++;
      }
      return chunk;
    })
    .join('');
};

// ---- 共有ボタン -----------------------------------------------------------
//
// ★ SNS の公式ボタン（JavaScript の SDK）は使いません。
//   あれは Cookie を置き、読者を追跡します。**このサイトは追跡していません。**
//   ここに置くのは、**ただのリンク**です。押すまで何も起きません。
//
// ★ 「シェアしてください」と煽らないこと。数を出さないこと。

const shareBlock = (a) => {
  const url = `${baseUrl}/articles/${a.slug}.html`;
  const text = a.title;

  const x = `https://x.com/intent/post?text=${encodeURIComponent(text)}&url=${encodeURIComponent(url)}`;
  const hatena = `https://b.hatena.ne.jp/entry/s/${url.replace(/^https?:\/\//, '')}`;
  const line = `https://social-plugins.line.me/lineit/share?url=${encodeURIComponent(url)}`;

  return `<aside class="share">
  <p class="share-title">この記事を人に教える</p>
  <ul class="share-list">
    <li><a href="${escapeAttr(x)}" target="_blank" rel="noopener nofollow">X で共有</a></li>
    <li><a href="${escapeAttr(hatena)}" target="_blank" rel="noopener nofollow">はてなブックマーク</a></li>
    <li><a href="${escapeAttr(line)}" target="_blank" rel="noopener nofollow">LINE で送る</a></li>
    <li><button type="button" class="share-copy" data-url="${escapeAttr(url)}">リンクをコピー</button></li>
  </ul>
<script>
(function () {
  var b = document.querySelector('.share-copy');
  if (!b || !navigator.clipboard) return;
  b.addEventListener('click', function () {
    navigator.clipboard.writeText(b.getAttribute('data-url')).then(function () {
      var t = b.textContent;
      b.textContent = 'コピーしました';
      setTimeout(function () { b.textContent = t; }, 1600);
    });
  });
})();
</script>
</aside>`;
};

// ---- 悩みから探す（タグ） -------------------------------------------------
//
// カテゴリは「対象の分類」であって、読者の悩みではない。
// 読者は「学習法」を探して来ない。「暗記」「続かない」で来る。
//
// ★ 必ず守る2本の線がある（越えたら、このサイトは別物になる）
//
//   1. タグページに、記事へのリンク以外を1文字も書かない
//      → 解説を書き始めた瞬間、それは「勉強法辞典」になる（企画として却下済み）
//
//   2. タグは「読者の言葉」だけ。「こちらの判定」をタグにしない
//      → 「根拠なし」「被験者は大学生」をタグにした瞬間、それは糾弾リストになる（却下済み）
//
// タグの語彙は下の固定リストだけ。articles.json の tags にこれ以外を書いたら、
// site/verify.mjs が公開を止める。語を増やしたくなったら、勝手に足さずオーナーに聞くこと。

const TAG_VOCAB = [
  '暗記', '復習', '集中', '続かない', '資格', '英語', '試験直前', 'ノート',
];

const tagSlug = (t) =>
  ({
    暗記: 'anki', 復習: 'fukushu', 集中: 'shuchu', 続かない: 'tsuzukanai',
    資格: 'shikaku', 英語: 'eigo', 試験直前: 'chokuzen', ノート: 'note',
  }[t] ?? encodeURIComponent(t));

// 記事が2本以上あるタグにだけページを作る。
// 1本しかないタグのページは、リンクが1本あるだけの空ページになる。
const tagMap = new Map();
for (const a of meta.filter((m) => m.published)) {
  for (const t of a.tags ?? []) {
    if (!TAG_VOCAB.includes(t)) continue;
    if (!tagMap.has(t)) tagMap.set(t, []);
    tagMap.get(t).push(a);
  }
}
const tags = [...tagMap.entries()].filter(([, items]) => items.length >= 2);

// トップページに出す入口。ここも、リンク以外は書かない。
const tagNav = tags.length
  ? `<nav class="tagnav">
  <p class="tagnav-title">悩みから探す</p>
  <ul class="tagnav-list">
${tags
  .sort((a, b) => b[1].length - a[1].length)
  .map(
    ([t, items]) =>
      `    <li><a href="tag/${tagSlug(t)}.html">${escapeHtml(t)}<span class="tagnav-n">${items.length}</span></a></li>`
  )
  .join('\n')}
  </ul>
</nav>`
  : '';

// 記事の下に出す導線
const tagLinks = (a, rootPath) => {
  const own = (a.tags ?? []).filter((t) => tagMap.get(t)?.length >= 2);
  if (!own.length) return '';
  return `<p class="tag-links">この記事は次の悩みに関わります: ${own
    .map(
      (t) =>
        `<a class="tag-chip" href="${rootPath}tag/${tagSlug(t)}.html">${escapeHtml(t)}</a>`
    )
    .join(' ')}</p>`;
};

// ---- 次に調べること -----------------------------------------------------
//
// 完成したものだけを並べるサイトには、明日また来る理由がありません。
// 「次に何を調べるか」を先に見せることで、読者に予定ができます。
//
// ★ 結論は書きません（まだ調べていないので、書けるわけがない）。
//   書くのは「これから調べる」という予定だけです。

const nextTopics = (() => {
  const topicsFile = join(ROOT, 'topics.json');
  if (!existsSync(topicsFile)) return '';

  const t = JSON.parse(read(topicsFile));
  const queued = (t.topics ?? []).filter((x) => x.status === 'queued').slice(0, 5);
  if (!queued.length) return '';

  return `<aside class="next">
  <p class="next-title">次に調べること</p>
  <p class="next-lead">1本ずつ、出典を辿って調べています。<strong>結果がどうなるかは、調べ終わるまで分かりません。</strong>「根拠が見つかりませんでした」で終わることもあります。</p>
  <ol class="next-list">
${queued.map((q) => `    <li>${escapeHtml(q.theme)}</li>`).join('\n')}
  </ol>
  ${
    cfg.askUrl
      ? `<p class="next-ask">調べてほしいことがあれば、<a href="${escapeAttr(cfg.askUrl)}" target="_blank" rel="noopener">ここから送ってください</a>。読者から届いたものを、最優先で調べます。</p>`
      : ''
  }
</aside>`;
})();

// ---- カードに載せる中身 ----------------------------------------------
//
// カードは「読むかどうかを決める場所」です。タイトルと要約だけでは、決められません。
//
// ★ ここに出すのは、すべて機械が記事そのものから拾ったものだけです。
//   カード用に「売り文句」を別途書かせないこと。書かせた瞬間、それは煽り文になります。
//
//   答え    … 記事の2番目の見出し（＝答えそのもの。style-guide §5 で義務にした）
//   図     … 記事に埋め込まれている論文の数値グラフ（新しく作らない。使い回す）
//   悩みタグ … articles.json の tags

const cardAnswer = new Map();
const cardFigure = new Map();

for (const a of meta) {
  const p = join(ROOT, 'articles', `${a.slug}.md`);
  if (!existsSync(p)) continue;
  const md = read(p);

  const heads = [...md.matchAll(/^##\s+(.+)$/gm)].map((m) => m[1].trim());
  if (heads[1]) cardAnswer.set(a.slug, heads[1]);

  const fig = md.match(/^::figure:([\w-]+)::/m);
  if (fig) cardFigure.set(a.slug, fig[1]);
}

// 記事に入っている図を、そのままカードにも出す。
//
// ★ カード用の図を新しく作らないこと。記事と違う図をカードに出したら、それは釣りです。
// ★ ただし matrix（表形式）はカードに出しません。カード1枚に収まらないからです。
//   **表は、一部だけ見せると嘘になります。**
const figType = JSON.parse(read(join(SITE, 'figures.json'))).figures ?? {};

const cardFig = (slug) => {
  const id = cardFigure.get(slug);
  if (!id || !FIGURES[id]) return '';
  if (figType[id]?.type === 'matrix') return '';
  return `      <div class="card-fig">${FIGURES[id]}</div>`;
};

const cardFacts = (a) => {
  const bits = [];
  const own = (a.tags ?? []).filter((t) => tagMap.get(t)?.length >= 2);
  for (const t of own.slice(0, 3)) bits.push(`<span class="fact-tag">${escapeHtml(t)}</span>`);
  return bits.join('');
};

// ---- 出力先を作り直す -------------------------------------------

rmSync(DIST, { recursive: true, force: true });
mkdirSync(DIST, { recursive: true });

// ---- 記事ページ --------------------------------------------------
//
// 記事が公開されない条件は2つ。
//
//   ① published: false        … 寝かせる（出す予定が無い）
//   ② date が未来の日付        … まだ公開日が来ていない
//
// ②は「先出し」の仕組みです。公開日の数日前に書き上げておくと、その間だけ
// メンバーのページに出ます。公開日が来たら、自動で全員に出ます。

// 日本時間の「今日」。ビルドが動く場所（GitHub は UTC）に結果が左右されないようにする。
const today = new Date(Date.now() + 9 * 3600 * 1000).toISOString().slice(0, 10);

const published = [];
const heldBack = [];

for (const a of meta) {
  const mdPath = join(ROOT, 'articles', `${a.slug}.md`);

  if (!existsSync(mdPath)) {
    console.error(`  !! 記事が見つかりません: articles/${a.slug}.md （articles.json に書かれているのに）`);
    process.exitCode = 1;
    continue;
  }
  if (!a.published) { heldBack.push(a.slug); continue; }
  if (a.date > today) { heldBack.push(a.slug); continue; } // 公開日がまだ来ていない

  const { body, toc } = withToc(markdownToHtml(read(mdPath)));

  const page = fill(tpl.article, {
    BODY: addInternalLinks(body, a.slug),
    TOC: toc,
    TITLE: escapeHtml(a.title),
    SUBTITLE: escapeHtml(a.subtitle),
    CATEGORY: escapeHtml(a.category),
    CATEGORY_SLUG: catSlug(a.category),
    DATE: a.date,
    DATE_LABEL: a.date.replace(/-/g, '.'),
    PR_BANNER: prBanner(a.slug),
    SHARE: shareBlock(a),
    SERIES: seriesBlock(a),
    PRODUCTS: productBlock(a.slug),
    TAG_LINKS: tagLinks(a, '../'),
    RELATED: relatedBlock(a.slug, meta.filter((m) => m.published)),
    BOOK: bookBlock(),
    CTA: ctaFor('../'),
    ADSLOT: adSlot(),
    ROOT: '../',
  });

  write(
    join(DIST, 'articles', `${a.slug}.html`),
    renderPage({
      content: page,
      headTitle: `${a.title} | ${cfg.title}`,
      metaDesc: a.summary,
      canonical: `${baseUrl}/articles/${a.slug}.html`,
      ogType: 'article',
      rootPath: '../',
      ogSlug: a.slug,
      article: a,
    })
  );

  published.push(a);
  console.log(`  built  articles/${a.slug}.html`);
}

if (published.length === 0) {
  // 立ち上げ期は記事0本でもサイトの骨格を公開できるようにする（美容側は exit 1）。
  // 記事が1本でも入ったら、この警告は出なくなる。
  console.log('  -- 公開できる記事が0本です（site/articles.json の published を確認してください）');
}

// ---- トップページ ------------------------------------------------

const cards = published
  .map((a) =>
    fill(tpl.card, {
      SLUG: a.slug,
        SERIES_LABEL: seriesLabel(a) ? `<span class="card-series">${escapeHtml(seriesLabel(a))}</span>` : '',
        ANSWER: escapeHtml(cardAnswer.get(a.slug) ?? ''),
        FIGURE: cardFig(a.slug),
        FACTS: cardFacts(a),
      TITLE: escapeHtml(a.title),
      SUBTITLE: escapeHtml(a.subtitle),
      SUMMARY: escapeHtml(a.summary),
      CATEGORY: escapeHtml(a.category),
      DATE: a.date,
      DATE_LABEL: a.date.replace(/-/g, '.'),
      ROOT: '',
    })
  )
  .join('');

write(
  join(DIST, 'index.html'),
  renderPage({
    content: tpl.home
      .replace('{{ARTICLE_LIST}}', cards)
      .replace('{{TAGS}}', tagNav)
      .replace('{{NEXT}}', nextTopics)
      .replace('{{BOOK}}', bookBlock())
      .replace('{{CTA}}', ctaFor('')),
    headTitle: cfg.title,
    metaDesc: cfg.description,
    canonical: `${baseUrl}/`,
    ogType: 'website',
    rootPath: '',
    ogSlug: '_home',
  })
);
console.log('  built  index.html');

// ---- このブログについて -------------------------------------------

write(
  join(DIST, 'about.html'),
  renderPage({
    content: tpl.about,
    headTitle: `このブログについて | ${cfg.title}`,
    metaDesc: cfg.description,
    canonical: `${baseUrl}/about.html`,
    ogType: 'website',
    rootPath: '',
  })
);
console.log('  built  about.html');

// ---- プライバシーポリシー（フォームを出す前に必須） -----------------

write(
  join(DIST, 'privacy.html'),
  renderPage({
    content: tpl.privacy.replace('{{ADS_DISCLOSURE}}', adsDisclosure),
    headTitle: `プライバシーポリシー | ${cfg.title}`,
    metaDesc: 'このサイトが受け取る情報と、その使い道。',
    canonical: `${baseUrl}/privacy.html`,
    ogType: 'website',
    rootPath: '',
  })
);
console.log('  built  privacy.html');

// ---- CNAME（独自ドメインを GitHub Pages に伝えるファイル） ------------
//
// 独自ドメインは未取得。customDomain が空のあいだは何も書き出さない。
// オーナーがドメインを取ったら config.json の customDomain に入れるだけ。

if (cfg.customDomain) {
  write(join(DIST, 'CNAME'), `${cfg.customDomain}\n`);
  console.log(`  built  CNAME (${cfg.customDomain})`);
}

// ---- カテゴリ別のページ -------------------------------------------------
//
// トップに全部並べると読めなくなるので、カテゴリで切る。
// カテゴリは articles.json の category から自動で作る（増えても手を入れない）。

const categories = [...new Set(published.map((a) => a.category))];

for (const cat of categories) {
  const items = published.filter((a) => a.category === cat);

  const cards = items
    .map((a) =>
      fill(tpl.card, {
        SLUG: a.slug,
        SERIES_LABEL: seriesLabel(a) ? `<span class="card-series">${escapeHtml(seriesLabel(a))}</span>` : '',
        ANSWER: escapeHtml(cardAnswer.get(a.slug) ?? ''),
        FIGURE: cardFig(a.slug),
        FACTS: cardFacts(a),
        TITLE: escapeHtml(a.title),
        SUBTITLE: escapeHtml(a.subtitle),
        SUMMARY: escapeHtml(a.summary),
        CATEGORY: escapeHtml(a.category),
        DATE: a.date,
        DATE_LABEL: a.date.replace(/-/g, '.'),
        ROOT: '../',
      })
    )
    .join('');

  const content = `<section class="hero is-narrow">
  <p class="hero-lead">「${escapeHtml(cat)}」の記事</p>
  <p class="hero-body">${items.length} 本あります。すべて、論文・公的資料の一次情報まで辿って書いたものです。</p>
</section>

<ul class="article-list">
${cards}
</ul>

<p class="back-to-index"><a class="back-link" href="../index.html">すべての記事へ</a></p>`;

  write(
    join(DIST, 'category', `${catSlug(cat)}.html`),
    renderPage({
      content,
      headTitle: `「${cat}」の記事 | ${cfg.title}`,
      metaDesc: `${cfg.title}の「${cat}」に関する記事の一覧です。`,
      canonical: `${baseUrl}/category/${catSlug(cat)}.html`,
      ogType: 'website',
      rootPath: '../',
      ogSlug: '_home',
    })
  );
}
console.log(`  built  category/ (${categories.length} 個)`);

// ---- サイト内検索用のデータ ---------------------------------------------
//
// サーバーが無いので、検索は読者のブラウザの中で行う。
// そのためのデータをここで書き出す（記事が増えても自動で入る）。

write(
  join(DIST, 'search.json'),
  JSON.stringify(
    published.map((a) => ({
      slug: a.slug,
      title: a.title,
      subtitle: a.subtitle,
      summary: a.summary,
      category: a.category,
      date: a.date,
    }))
  )
);
console.log('  built  search.json');

// ---- 悩みから探す（タグページ） -------------------------------------------
// 語彙・tagMap・tagLinks の定義は、記事ページより前（上）にある。

for (const [tag, items] of tags) {
  const cards = items
    .sort((a, b) => (a.date < b.date ? 1 : -1))
    .map((a) =>
      fill(tpl.card, {
        SLUG: a.slug,
        SERIES_LABEL: seriesLabel(a) ? `<span class="card-series">${escapeHtml(seriesLabel(a))}</span>` : '',
        ANSWER: escapeHtml(cardAnswer.get(a.slug) ?? ''),
        FIGURE: cardFig(a.slug),
        FACTS: cardFacts(a),
        TITLE: escapeHtml(a.title),
        SUBTITLE: escapeHtml(a.subtitle),
        SUMMARY: escapeHtml(a.summary),
        CATEGORY: escapeHtml(a.category),
        DATE: a.date,
        DATE_LABEL: a.date.replace(/-/g, '.'),
        ROOT: '../',
      })
    )
    .join('');

  // ★ ここに解説を書かないこと。記事へのリンクだけを置く。
  const content = `<section class="hero is-narrow">
  <p class="hero-lead">「${escapeHtml(tag)}」に関わる記事</p>
  <p class="hero-body">${items.length} 本あります。</p>
</section>

<ul class="article-list">
${cards}
</ul>

<p class="back-to-index"><a class="back-link" href="../index.html">すべての記事へ</a></p>`;

  write(
    join(DIST, 'tag', `${tagSlug(tag)}.html`),
    renderPage({
      content,
      headTitle: `「${tag}」に関わる記事 | ${cfg.title}`,
      metaDesc: `${cfg.title}の「${tag}」に関わる記事の一覧です。`,
      canonical: `${baseUrl}/tag/${tagSlug(tag)}.html`,
      ogType: 'website',
      rootPath: '../',
      ogSlug: '_home',
    })
  );
}
console.log(`  built  tag/ (${tags.length} 個)`);

// ---- メンバーのページ（推測できないURL） ---------------------------------
//
// 静的サイトなのでログイン認証は持てない。だから「推測できないURL」を鍵の代わりにする。
//
// ★ URL は公開リポジトリに置かない。
//   環境変数 MEMBER_TOKEN から読む（手元は auto/.env、GitHub Actions は Secrets）。
//
// ★ そして、この鍵は「隠し情報の鍵」ではない。
//   記事も検証メモもソースコードも、すべて公開リポジトリにある。探せば見つかる。
//   隠していないものを「限定」と呼んで売った瞬間、このブログの武器が壊れる。

const memberToken = secret('MEMBER_TOKEN');

if (memberToken && memOn) {
  const memos = existsSync(join(SITE, 'memos.json'))
    ? JSON.parse(read(join(SITE, 'memos.json'))).memos ?? []
    : [];
  const topics = existsSync(join(ROOT, 'topics.json'))
    ? JSON.parse(read(join(ROOT, 'topics.json'))).topics ?? []
    : [];

  const queued = topics.filter((t) => t.status === 'queued');

  // ① 先出し。公開日がまだ来ていない記事を、本文ごとメンバーにだけ出す。
  const upcoming = heldBack
    .map((slug) => meta.find((m) => m.slug === slug))
    .filter((a) => a && a.published && a.date > today)
    .sort((a, b) => (a.date < b.date ? -1 : 1));

  for (const a of upcoming) {
    const { body, toc } = withToc(markdownToHtml(read(join(ROOT, 'articles', `${a.slug}.md`))));
    const page = fill(tpl.article, {
      BODY: body,
      TOC: toc,
      TITLE: escapeHtml(a.title),
      SUBTITLE: escapeHtml(a.subtitle),
      CATEGORY: escapeHtml(a.category),
      CATEGORY_SLUG: catSlug(a.category),
      DATE: a.date,
      DATE_LABEL: `${a.date.replace(/-/g, '.')} 公開予定`,
      PR_BANNER: '',
      SHARE: '',
      SERIES: '',
      PRODUCTS: '',
      TAG_LINKS: '',
      RELATED: '',
      BOOK: '',
      CTA: '',
      ADSLOT: '',
      ROOT: '../../',
    });
    write(
      join(DIST, 'm', memberToken, `${a.slug}.html`),
      renderPage({
        content: page,
        headTitle: `${a.title} | ${cfg.title}`,
        metaDesc: a.summary,
        canonical: `${baseUrl}/articles/${a.slug}.html`,
        ogType: 'article',
        rootPath: '../../',
        ogSlug: '_home',
        noindex: true,
      })
    );
  }

  const preview = upcoming.length
    ? `<ol class="mem-list">
${upcoming
  .map(
    (a) => `    <li><a href="${a.slug}.html"><strong>${escapeHtml(a.title)}</strong></a>${
      a.subtitle ? `<br><span class="mem-sub">${escapeHtml(a.subtitle)}</span>` : ''
    }<br><span class="mem-sub">${a.date.replace(/-/g, '.')} 公開予定</span></li>`
  )
  .join('\n')}
</ol>
<p class="mem-note">公開日が来たら、この記事は自動で全員に出ます。読めるのが数日早いだけです。それ以上のことは約束していません。</p>`
    : `<p class="mem-empty">いまはありません。書き上がった記事は、そのまま公開しています。溜めていません。</p>`;

  // ② 記事にならなかった検証メモ
  const memoList = memos.length
    ? memos
        .map(
          (m) => `  <li class="memo">
    <p class="memo-theme">${escapeHtml(m.theme)}</p>
    <p class="memo-why"><span class="memo-label">記事にしなかった理由</span>${escapeHtml(m.why)}</p>
    ${m.note ? `<p class="memo-note">${escapeHtml(m.note)}</p>` : ''}
    <p class="memo-date">${escapeHtml(m.date ?? '')}</p>
  </li>`
        )
        .join('\n')
    : `  <li class="mem-empty">まだありません。空振りが出たら、ここに正直に積んでいきます。</li>`;

  // ③ 舞台裏の数字（すべて機械が数えたもの。手で書かない）
  const backstage = `<table class="mem-table">
  <tbody>
    <tr><th>公開した記事</th><td>${published.length} 本</td></tr>
    <tr><th>これから調べるテーマ</th><td>${queued.length} 件</td></tr>
    <tr><th>記事にならなかったテーマ</th><td>${memos.length} 件</td></tr>
  </tbody>
</table>
<p class="mem-note">この表の数字は、すべて機械が数えたものです。手で書き足していません。数えられなかったものは「未計測」と書きます。0 とは書きません。</p>`;

  const content = `<section class="hero is-narrow">
  <p class="hero-lead">メンバーのページ</p>
  <p class="hero-body">支援していただき、ありがとうございます。この検証が続いているのは、あなたのおかげです。</p>
</section>

<section class="mem-honest">
  <p class="mem-honest-title">最初に、正直に書いておきます。</p>
  <p>このページに、<strong>鍵のかかった情報はありません。</strong>記事も、下の検証メモも、このサイトを作っているプログラムも、すべて GitHub で公開しています。探せば、お金を払わなくても見つかります。</p>
  <p><strong>あなたが払っているのは、隠された情報へのアクセス権ではありません。</strong>この検証が来月も続くための費用です。それ以上のものを売るつもりはありません。「限定」と称して、実は誰でも読めるものを売る——それをやった時点で、このブログを読む理由が無くなります。</p>
  <p class="mem-honest-url">なお、このページのURLは、他の人に転送できてしまいます。<strong>技術的に防いでいません。</strong>共有しないでください、とだけお願いします。</p>
</section>

<h2>次に出る記事</h2>
${preview}

<h2>記事にならなかったもの</h2>
<p class="mem-lead">調べたけれど、記事にしなかったテーマです。<strong>空振りを隠すと、当たりの信用が無くなります。</strong>だから残します。</p>
<ul class="memos">
${memoList}
</ul>

<h2>これから調べること</h2>
${
  queued.length
    ? `<ol class="mem-list">
${queued.map((q) => `    <li>${escapeHtml(q.theme)}</li>`).join('\n')}
</ol>`
    : '<p class="mem-empty">いまは空です。</p>'
}
${
  mem.voteUrl
    ? `<p class="mem-vote"><a class="plan-button" href="${escapeAttr(mem.voteUrl)}" target="_blank" rel="noopener">次に調べるテーマに投票する</a></p>`
    : '<p class="mem-empty">投票の受付は準備中です。</p>'
}

<h2>舞台裏の数字</h2>
${backstage}

<p class="back-to-index"><a class="back-link" href="../../index.html">サイトへ戻る</a></p>`;

  write(
    join(DIST, 'm', memberToken, 'index.html'),
    renderPage({
      content,
      headTitle: `メンバーのページ | ${cfg.title}`,
      metaDesc: 'メンバー向けのページです。',
      canonical: `${baseUrl}/m/${memberToken}/`,
      ogType: 'website',
      rootPath: '../../',
      ogSlug: '_home',
      noindex: true,
    })
  );
  console.log(`  built  m/*/ (メンバーのページ)`);
} else if (memOn) {
  console.error('  !! メンバーのページを作れません: MEMBER_TOKEN が未設定です（auto/.env）');
  process.exitCode = 1;
}

// ---- 404 ---------------------------------------------------------------

write(
  join(DIST, '404.html'),
  renderPage({
    content: read(join(SITE, 'templates', '404.html')),
    headTitle: `ページが見つかりません | ${cfg.title}`,
    metaDesc: 'お探しのページは見つかりませんでした。',
    canonical: `${baseUrl}/404.html`,
    ogType: 'website',
    rootPath: '',
  })
);
console.log('  built  404.html');

// ---- お問い合わせ -----------------------------------------------------

write(
  join(DIST, 'contact.html'),
  renderPage({
    content: fill(tpl.contact, { ASK_URL: escapeAttr(cfg.askUrl ?? '') }),
    headTitle: `お問い合わせ | ${cfg.title}`,
    metaDesc:
      '調べてほしいこと、記事の誤りの指摘、取材のご依頼。教材会社・資格スクール・教育系メディアからの監修や執筆はお受けしていません。',
    canonical: `${baseUrl}/contact.html`,
    ogType: 'website',
    rootPath: '',
  })
);
console.log('  built  contact.html');

// ---- メンバーシップ / 特定商取引法 -----------------------------------

if (memOn) {
  write(
    join(DIST, 'membership.html'),
    renderPage({
      content: tpl.membership.replace('{{MEMBERSHIP_PLANS}}', membershipPlansHtml()),
      headTitle: `この検証を、続けさせてください | ${cfg.title}`,
      metaDesc:
        '記事はこれからも全部無料です。メンバーシップは「この検証を続けてほしい」という支援としていただきます。',
      canonical: `${baseUrl}/membership.html`,
      ogType: 'website',
      rootPath: '',
    })
  );
  console.log('  built  membership.html');

  const priceList = memPlans
    .map((p) => `${escapeHtml(p.name)}: 月額 ${Number(p.price).toLocaleString('ja-JP')}円`)
    .join('<br>');

  write(
    join(DIST, 'tokushoho.html'),
    renderPage({
      content: fill(tpl.tokushoho, {
        LEGAL_NAME: escapeHtml(mem.legalName),
        CONTACT_EMAIL: escapeHtml(mem.contactEmail),
        PRICE_LIST: priceList,
        TODAY: today.replace(/^(\d+)-(\d+)-(\d+)$/, (_, y, m, d) => `${y}年${+m}月${+d}日`),
      }),
      headTitle: `特定商取引法に基づく表記 | ${cfg.title}`,
      metaDesc: '特定商取引法に基づく表記',
      canonical: `${baseUrl}/tokushoho.html`,
      ogType: 'website',
      rootPath: '',
    })
  );
  console.log('  built  tokushoho.html');
} else {
  console.log('  -- メンバーシップは非表示（site/config.json の membership が未設定です）');
}

// ---- ads.txt（AdSense が要求する所有証明） --------------------------

if (adsCodeOn) {
  const pub = ads.adsenseClientId.replace(/^ca-/, '');
  write(join(DIST, 'ads.txt'), `google.com, ${pub}, DIRECT, f08c47fec0942fa0\n`);
  console.log('  built  ads.txt');
}

// ---- サイトマップ / robots ----------------------------------------

const sitemap = `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
<url><loc>${baseUrl}/</loc></url>
<url><loc>${baseUrl}/about.html</loc></url>
<url><loc>${baseUrl}/contact.html</loc></url>
<url><loc>${baseUrl}/privacy.html</loc></url>
${categories.map((c) => `<url><loc>${baseUrl}/category/${catSlug(c)}.html</loc></url>`).join('\n')}
${tags.map(([t]) => `<url><loc>${baseUrl}/tag/${tagSlug(t)}.html</loc></url>`).join('\n')}
${published
  .map((a) => `<url><loc>${baseUrl}/articles/${a.slug}.html</loc><lastmod>${a.date}</lastmod></url>`)
  .join('\n')}
</urlset>
`;
write(join(DIST, 'sitemap.xml'), sitemap);
// メンバーのページは検索させない（sitemap にも入れない。noindex も head に入れてある）
write(
  join(DIST, 'robots.txt'),
  `User-agent: *\nAllow: /\nDisallow: /m/\nSitemap: ${baseUrl}/sitemap.xml\n`
);
console.log('  built  sitemap.xml, robots.txt');

// ---- CSS など ------------------------------------------------------

cpSync(join(SITE, 'assets'), join(DIST, 'assets'), { recursive: true });
console.log('  built  assets/');

// ---- 結果 ----------------------------------------------------------

console.log('');
console.log(`DONE. ${published.length} 本を公開 -> site/dist`);
if (heldBack.length) {
  const sleeping = heldBack.filter((s) => !meta.find((m) => m.slug === s)?.published);
  const upcoming = heldBack.filter((s) => meta.find((m) => m.slug === s)?.published);
  if (upcoming.length) {
    console.log(`公開待ち（日付が来たら自動で出ます・いまはメンバーのページのみ）: ${upcoming.join(', ')}`);
  }
  if (sleeping.length) {
    console.log(`寝かせ中（articles.json の published:false）: ${sleeping.join(', ')}`);
  }
}
