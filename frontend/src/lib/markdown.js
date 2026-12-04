/* 今日灵感的 Markdown 渲染与标签解析（GFM 常用子集，无依赖）。
   标签的唯一数据源是正文：#xx（# 后无空格）即标签，# 后带空格是标题。
   本文件是纯函数，node:test 直接覆盖（tests/inspiration.test.mjs）。
   不追求 CommonMark 全量（嵌套引用、脚注、HTML 内嵌不支持）——灵感不是
   文档，够用即止。 */

const escHtml = (s) =>
  String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);

/* 行内占位符：U+0001，正文不可能出现；用 fromCharCode 生成，源码里不落
   控制字符。防止被抽走的代码/链接里的普通数字被还原正则误伤。 */
const PH = String.fromCharCode(1);
const PH_RE = new RegExp(PH + "(\\d+)" + PH, "g");

/* 从正文解析标签（# 后无空格；前面必须是行首或空白/括号，避免误吃网址锚点）。 */
export function parseTags(body) {
  const out = [];
  const re = /(?:^|[\s（(])#([\p{L}\p{N}_-]+)/gmu;
  let m;
  while ((m = re.exec(body))) {
    if (!out.includes(m[1])) out.push(m[1]);
  }
  return out;
}

/* 行内规则。代码/图片/链接/自动链接先用占位符抽走，避免内部字符被后续
   规则误伤，最后统一还原。opts.stripTags：剥掉 #标签 记号（阅读层用——
   标签已在分组标题上，正文阅读不需要看到语法；编辑预览不传，保留高亮）。 */
function inline(s, opts) {
  const stash = [];
  const keep = (html) => {
    stash.push(html);
    return PH + (stash.length - 1) + PH;
  };
  let out = escHtml(s);
  out = out.replace(/`([^`]+)`/g, (m, c) => keep("<code>" + c + "</code>"));
  out = out.replace(/!\[([^\]]*)\]\((https?:\/\/[^\s)]+)\)/g, (m, a, u) => keep('<img src="' + u + '" alt="' + a + '" loading="lazy">'));
  out = out.replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g, (m, t, u) => keep('<a href="' + u + '" target="_blank" rel="noopener">' + t + "</a>"));
  out = out.replace(/(^|[\s（(])(https?:\/\/[^\s<)。，；！？、]+)/g, (m, p, u) => p + keep('<a href="' + u + '" target="_blank" rel="noopener">' + u + "</a>"));
  out = out.replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>");
  out = out.replace(/__([^_]+)__/g, "<strong>$1</strong>");
  out = out.replace(/~~([^~]+)~~/g, "<del>$1</del>");
  out = out.replace(/==([^=]+)==/g, "<mark>$1</mark>");
  out = out.replace(/(^|[^*])\*([^*\n]+)\*/g, "$1<em>$2</em>");
  if (opts && opts.stripTags) out = out.replace(/(^|[\s（(])#[\p{L}\p{N}_-]+/gu, "$1");
  else out = out.replace(/(^|[\s（(])#([\p{L}\p{N}_-]+)/gu, '$1<span class="tag">#$2</span>');
  return out.replace(PH_RE, (m, i) => stash[+i]);
}

/* 嵌套列表：按缩进宽度开闭 <ul>/<ol>；任务项渲染 checkbox——默认只读
   （预览用）；opts.taskHook 时可交互并带 data-n（块内任务序号），勾选
   回写源码由调用方（MdEditor 块模型）完成。 */
function buildList(items, opts, counter) {
  let html = "";
  const stack = [];
  const open = (it) => {
    stack.push({ indent: it.indent, ordered: it.ordered });
    html += it.ordered ? "<ol>" : "<ul>";
  };
  const close = () => {
    html += stack.pop().ordered ? "</ol>" : "</ul>";
  };
  items.forEach((it) => {
    while (stack.length && it.indent < stack[stack.length - 1].indent) close();
    if (!stack.length || it.indent > stack[stack.length - 1].indent) open(it);
    else if (it.ordered !== stack[stack.length - 1].ordered) {
      close();
      open(it);
    }
    const task = it.text.match(/^\[([ xX])\]\s+(.*)/);
    if (task) {
      const done = task[1] !== " ";
      const idx = counter ? counter.n++ : 0;
      const cb =
        opts && opts.taskHook
          ? `<input type="checkbox" class="taskcb" data-n="${idx}"${done ? " checked" : ""}>`
          : `<input type="checkbox" class="taskcb" disabled${done ? " checked" : ""}>`;
      html += `<li class="task${done ? " done" : ""}"><label>${cb}<span>${inline(task[2], opts)}</span></label></li>`;
    } else {
      html += "<li>" + inline(it.text, opts) + "</li>";
    }
  });
  while (stack.length) close();
  return html;
}

/* 块级渲染：输入 Markdown 源码，输出安全的 HTML 字符串（全部文本已转义）。
   opts.stripTags：剥掉 #标签 记号（阅读层用），默认保留并高亮（编辑预览用）。 */
export function renderMd(src, opts) {
  const lines = String(src).split("\n");
  let html = "",
    i = 0;
  const taskCounter = { n: 0 };
  const isTableSep = (s) => /^\s*\|?[\s:|-]+\|?\s*$/.test(s) && s.indexOf("-") !== -1;
  while (i < lines.length) {
    const t = lines[i].trimEnd();
    let m;
    if (!t.trim()) {
      i++;
      continue;
    }
    // 代码块
    if (/^```/.test(t.trim())) {
      const buf = [];
      i++;
      while (i < lines.length && !/^```/.test(lines[i].trim())) {
        buf.push(lines[i]);
        i++;
      }
      i++; // 跳过收尾 ```
      html += "<pre><code>" + escHtml(buf.join("\n")) + "</code></pre>";
      continue;
    }
    // 标题：# → h2 … #### → h4（页面里不抢 h1；# 后需要空格，否则视为 #标签）
    if ((m = t.match(/^(#{1,4})\s+(.*)/))) {
      const lv = Math.min(m[1].length + 1, 4);
      html += `<h${lv}>` + inline(m[2], opts) + `</h${lv}>`;
      i++;
      continue;
    }
    // 分割线
    if (/^\s*(-{3,}|\*{3,}|_{3,})\s*$/.test(t)) {
      html += "<hr>";
      i++;
      continue;
    }
    // 引用（连续 > 行合并为一段，>> 压平）
    if (/^>\s?/.test(t)) {
      const buf = [];
      while (i < lines.length && /^>\s?/.test(lines[i].trimEnd())) {
        buf.push(lines[i].trimEnd().replace(/^>+\s?/, ""));
        i++;
      }
      html += "<blockquote>" + buf.map((x) => inline(x, opts)).join("<br>") + "</blockquote>";
      continue;
    }
    // 表格（表头行 + 分隔行 + 数据行，支持 :-- 对齐）
    if (t.indexOf("|") !== -1 && i + 1 < lines.length && isTableSep(lines[i + 1])) {
      const splitRow = (r) => {
        r = r.trim();
        if (r.charAt(0) === "|") r = r.slice(1);
        if (r.slice(-1) === "|") r = r.slice(0, -1);
        return r.split("|").map((c) => c.trim());
      };
      const head = splitRow(t);
      const aligns = splitRow(lines[i + 1]).map((c) =>
        c.charAt(0) === ":" && c.slice(-1) === ":" ? "center" : c.slice(-1) === ":" ? "right" : "left",
      );
      i += 2;
      const rows = [];
      while (i < lines.length && lines[i].trim() && lines[i].indexOf("|") !== -1) {
        rows.push(splitRow(lines[i].trimEnd()));
        i++;
      }
      html +=
        "<table><thead><tr>" +
        head.map((c, j) => `<th style="text-align:${aligns[j] || "left"}">` + inline(c, opts) + "</th>").join("") +
        "</tr></thead><tbody>" +
        rows.map((r) => "<tr>" + r.map((c, j) => `<td style="text-align:${aligns[j] || "left"}">` + inline(c, opts) + "</td>").join("") + "</tr>").join("") +
        "</tbody></table>";
      continue;
    }
    // 列表（连续行收集后按缩进嵌套；支持 - * + 与 1. 1) 两种有序写法）
    if (/^(\s*)([-*+]|\d+[.)])\s+/.test(t)) {
      const items = [];
      while (i < lines.length) {
        const mm = lines[i].trimEnd().match(/^(\s*)([-*+]|\d+[.)])\s+(.*)/);
        if (!mm) break;
        items.push({ indent: mm[1].replace(/\t/g, "  ").length, ordered: /^\d/.test(mm[2]), text: mm[3] });
        i++;
      }
      html += buildList(items, opts, taskCounter);
      continue;
    }
    // 段落：吃到空行或下一个块级元素为止
    const buf = [t];
    i++;
    while (i < lines.length) {
      const nt = lines[i].trimEnd();
      if (!nt.trim() || /^(#{1,4}\s|```|>\s?|\s*[-*+]\s|\s*\d+[.)]\s)/.test(nt) || /^\s*(-{3,}|\*{3,}|_{3,})\s*$/.test(nt)) break;
      if (nt.indexOf("|") !== -1 && i + 1 < lines.length && isTableSep(lines[i + 1])) break;
      buf.push(nt);
      i++;
    }
    html += "<p>" + buf.map((x) => inline(x, opts)).join("<br>") + "</p>";
  }
  return html;
}

/* 块切分：把源码切成块（代码块/标题/分割线/引用组/表格/列表组/段落），
   边界规则与 renderMd 完全一致——编辑即预览的块模型用它就地编辑。
   重构约定：blocks.join("\n\n") 后再次切分得到同样的块（幂等）。 */
export function splitBlocks(src) {
  const lines = String(src).split("\n");
  const blocks = [];
  let i = 0;
  const isTableSep = (s) => /^\s*\|?[\s:|-]+\|?\s*$/.test(s) && s.indexOf("-") !== -1;
  while (i < lines.length) {
    const t = lines[i].trimEnd();
    if (!t.trim()) {
      i++;
      continue;
    }
    const start = i;
    if (/^```/.test(t.trim())) {
      i++;
      while (i < lines.length && !/^```/.test(lines[i].trim())) i++;
      i++; // 收尾 ```（或未闭合到文末）
      blocks.push(lines.slice(start, Math.min(i, lines.length)).join("\n"));
      continue;
    }
    if (/^(#{1,4})\s+/.test(t) || /^\s*(-{3,}|\*{3,}|_{3,})\s*$/.test(t)) {
      blocks.push(t);
      i++;
      continue;
    }
    if (/^>\s?/.test(t)) {
      while (i < lines.length && /^>\s?/.test(lines[i].trimEnd())) i++;
      blocks.push(lines.slice(start, i).join("\n"));
      continue;
    }
    if (t.indexOf("|") !== -1 && i + 1 < lines.length && isTableSep(lines[i + 1])) {
      i += 2;
      while (i < lines.length && lines[i].trim() && lines[i].indexOf("|") !== -1) i++;
      blocks.push(lines.slice(start, i).join("\n"));
      continue;
    }
    if (/^(\s*)([-*+]|\d+[.)])\s+/.test(t)) {
      while (i < lines.length && /^(\s*)([-*+]|\d+[.)])\s+/.test(lines[i].trimEnd())) i++;
      blocks.push(lines.slice(start, i).join("\n"));
      continue;
    }
    // 段落：与 renderMd 同一条延续规则
    i++;
    while (i < lines.length) {
      const nt = lines[i].trimEnd();
      if (!nt.trim() || /^(#{1,4}\s|```|>\s?|\s*[-*+]\s|\s*\d+[.)]\s)/.test(nt) || /^\s*(-{3,}|\*{3,}|_{3,})\s*$/.test(nt)) break;
      if (nt.indexOf("|") !== -1 && i + 1 < lines.length && isTableSep(lines[i + 1])) break;
      i++;
    }
    blocks.push(lines.slice(start, i).join("\n"));
  }
  return blocks;
}

/* 汇总列表用的纯文本摘要（剥掉 Markdown 记号与 #标签——行已按标签归组，
   摘要里再带一遍 #xx 是冗余；只影响显示，正文与搜索不受影响）。 */
export function notePlain(body) {
  return body
    .replace(/```[\s\S]*?```/g, " [代码] ")
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    .replace(/^\s*\|?[\s:|-]+\|?\s*$/gm, " ")
    .replace(/\|/g, " ")
    .replace(/^\s*[-*+]\s+\[[ xX]\]\s*/gm, "")
    .replace(/(^|[\s（(])#[\p{L}\p{N}_-]+/gu, "$1")
    .replace(/^[#>\s-]+/gm, "")
    .replace(/[*`~=]/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

/* 本地 YYYY-MM-DD（不用 toISOString——它会转 UTC，东八区把日期往前挪一天）。 */
export function localDayStr(d = new Date()) {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

/* 展示时间：服务端 created_at 是固定宽度 UTC 串（...Z），转本地日历日。
   今天/昨天带时分，更早只给月日。todayStr 传本地 YYYY-MM-DD（便于测试）。 */
export function fmtNoteTime(ts, todayStr) {
  const d = new Date(ts);
  if (Number.isNaN(d.getTime())) return "";
  const hm = `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
  const day = localDayStr(d);
  if (day === todayStr) return `今天 ${hm}`;
  const y = new Date(todayStr + "T00:00:00");
  y.setDate(y.getDate() - 1);
  if (day === localDayStr(y)) return `昨天 ${hm}`;
  return `${d.getMonth() + 1}月${d.getDate()}日`;
}
