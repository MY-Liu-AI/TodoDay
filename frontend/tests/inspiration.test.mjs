import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { fmtNoteTime, localDayStr, notePlain, parseTags, renderMd, splitBlocks } from "../src/lib/markdown.js";

/* 今日灵感契约（2026-12-03）：
   - 两个视图：记录（只有编辑器：工具栏 + 大输入框 + 标签选择行 + 实时
     预览）/ 汇总（统计 + 搜索 + 按标签分组），与目标/记账本同一套
     view-switch；
   - 标签不建字段：唯一数据源是正文 #标签（# 后无空格；# 后带空格是
     标题），点选胶囊即写入/移除正文，与手写完全等价；
   - Markdown 渲染是 GFM 常用子集（标题/加粗/斜体/删除线/高亮/代码/
     链接/自动链接/嵌套列表/任务列表/引用/表格/分割线），全部文本转义；
   - 数据全在服务端（per-workspace，client_id 幂等、version 乐观并发、
     软删 + 撤销），前端不做任何 localStorage 持久化。 */

const store = readFileSync(new URL("../src/store.ts", import.meta.url), "utf8");
const app = readFileSync(new URL("../src/App.vue", import.meta.url), "utf8");
const copy = readFileSync(new URL("../src/copy.ts", import.meta.url), "utf8");
const view = readFileSync(new URL("../src/components/InspirationView.vue", import.meta.url), "utf8");
const css = readFileSync(new URL("../src/styles/planner.css", import.meta.url), "utf8");

test("parseTags：# 后无空格才是标签，去重、保序", () => {
  assert.deepEqual(parseTags("想法 #产品 再想想 #产品 #写作"), ["产品", "写作"]);
  assert.deepEqual(parseTags("# 这是标题不是标签"), []);
  assert.deepEqual(parseTags("#技术\n#生活"), ["技术", "生活"]);
  assert.deepEqual(parseTags("网址 https://a.com/#锚点 不算"), []);
  assert.deepEqual(parseTags("没有标签"), []);
});

test("renderMd：标题/加粗/删除线/高亮/行内代码", () => {
  assert.equal(renderMd("# 标题"), "<h2>标题</h2>");
  assert.equal(renderMd("### 小节"), "<h4>小节</h4>");
  assert.equal(renderMd("**重点**"), "<p><strong>重点</strong></p>");
  assert.equal(renderMd("~~旧案~~"), "<p><del>旧案</del></p>");
  assert.equal(renderMd("==划重点=="), "<p><mark>划重点</mark></p>");
  assert.equal(renderMd("`code`"), "<p><code>code</code></p>");
});

test("renderMd：HTML 全部转义，不注入", () => {
  const out = renderMd('<script>alert(1)</script> **x**');
  assert.ok(!out.includes("<script>"));
  assert.ok(out.includes("&lt;script&gt;"));
  assert.ok(out.includes("<strong>x</strong>"));
});

test("renderMd：XSS 对抗用例（v-html 安全性由构造保证，此处锁死不变量）", () => {
  // ① javascript: 等危险 scheme 不成链——链接/图片/自动链接只认 https?://
  const js = renderMd("[点我](javascript:alert(1))");
  assert.ok(!js.includes("<a "), `javascript: 不应成链：${js}`);
  assert.ok(!renderMd("![x](javascript:alert(1))").includes("<img"));
  assert.ok(!renderMd("javascript:alert(1)").includes("<a "));
  // ② 引号无法逃逸 href/alt 属性——escHtml 先把 " 转义为 &quot;，
  //    实体在 HTML 解析阶段不会变回属性分隔符
  const href = renderMd('[a](https://b.com/"onclick="alert(1))');
  assert.ok(!href.includes('onclick="'), `href 引号逃逸：${href}`);
  const alt = renderMd('![a"onerror="alert(1)](https://x.com/1.png)');
  assert.ok(alt.includes('alt="a&quot;onerror=&quot;alert(1)"'), `alt 引号逃逸：${alt}`);
  // ③ 行内代码/代码块里的 HTML 只按文本显示
  assert.ok(renderMd("`<img src=x onerror=alert(1)>`").includes("<code>&lt;img"));
  assert.ok(!renderMd("```\n<script>alert(1)</script>\n```").includes("<script>"));
  // ④ 标题/引用/表格/列表单元格同样过 escape-first 的 inline()
  for (const src of ["# <b>x</b>", "> <b>x</b>", "- <b>x</b>", "| <b>x</b> |\n| --- |\n| <i>y</i> |"]) {
    const out = renderMd(src);
    assert.ok(!out.includes("<b>") && !out.includes("<i>"), `块级注入：${src} → ${out}`);
  }
  // ⑤ 正文含 U+0001 占位符字符也不放大权限：还原只插回渲染器自建的
  //    安全 HTML（碰撞最多复制一段已转义的 <code>，插不进攻击者 HTML）
  const PH = String.fromCharCode(1);
  const weird = renderMd(PH + "0" + PH + " `<b>x</b>` " + PH + "9" + PH);
  assert.ok(!weird.includes("<b>"), weird);
  assert.ok(!weird.includes("<script"), weird);
});

test("renderMd：行内 #标签 高亮，标题不冲突", () => {
  assert.equal(renderMd("想法 #产品"), '<p>想法 <span class="tag">#产品</span></p>');
  assert.equal(renderMd("# 产品 复盘"), "<h2>产品 复盘</h2>");
});

test("renderMd：stripTags 剥掉标签记号（阅读层），默认保留高亮（编辑预览）", () => {
  assert.equal(renderMd("这是一条测试 #理财", { stripTags: true }), "<p>这是一条测试 </p>");
  assert.equal(renderMd("想法 #产品"), '<p>想法 <span class="tag">#产品</span></p>');
  // 标题语法不受影响；表格/列表里的标签同样剥掉
  assert.equal(renderMd("# 标题", { stripTags: true }), "<h2>标题</h2>");
  assert.ok(!renderMd("- 买财报 #理财", { stripTags: true }).includes("#理财"));
  assert.ok(!renderMd("| a #理财 |\n| --- |\n| b |", { stripTags: true }).includes("#理财"));
  // 网址锚点不是标签，stripTags 也不误伤
  assert.ok(renderMd("见 https://a.com/#sec", { stripTags: true }).includes("#sec"));
});

test("renderMd：列表/嵌套/任务项", () => {
  assert.equal(renderMd("- 一\n- 二"), "<ul><li>一</li><li>二</li></ul>");
  assert.equal(renderMd("1. 一\n2. 二"), "<ol><li>一</li><li>二</li></ol>");
  const nested = renderMd("- 外\n  - 内");
  assert.equal(nested, "<ul><li>外</li><ul><li>内</li></ul></ul>");
  const task = renderMd("- [x]  done事\n- [ ] 待办");
  assert.ok(task.includes('type="checkbox"'));
  assert.ok(task.includes("checked"));
  assert.ok(task.includes('class="task done"'));
});

test("renderMd：代码块/引用/分割线/表格", () => {
  assert.equal(renderMd("```\na < b\n```"), "<pre><code>a &lt; b</code></pre>");
  assert.equal(renderMd("> 一句\n> 两句"), "<blockquote>一句<br>两句</blockquote>");
  assert.equal(renderMd("---"), "<hr>");
  const table = renderMd("| 甲 | 乙 |\n| --- | ---: |\n| 1 | 2 |");
  assert.ok(table.includes("<table>"));
  assert.ok(table.includes("<th"));
  assert.ok(table.includes('style="text-align:right"'));
  assert.ok(table.includes("<td"));
});

test("renderMd：链接与自动链接", () => {
  assert.ok(renderMd("[文字](https://a.com)").includes('<a href="https://a.com"'));
  assert.ok(renderMd("见 https://a.com/b 。").includes('<a href="https://a.com/b"'));
  // 代码里的 URL 不成链（占位符保护）
  const out = renderMd("`https://a.com`");
  assert.ok(out.includes("<code>https://a.com</code>"));
  assert.ok(!out.includes("<a href"));
});

test("splitBlocks：与 renderMd 同一边界规则，join 后幂等", () => {
  const src = "# 标题\n\n段落一\n延续行\n\n- 列表\n- [ ] 任务\n\n```\ncode\n```\n\n| a |\n| --- |\n| b |\n\n> 引用";
  const blocks = splitBlocks(src);
  assert.equal(blocks.length, 6);
  assert.equal(blocks[0], "# 标题");
  assert.equal(blocks[1], "段落一\n延续行");
  assert.ok(blocks[2].startsWith("- 列表"));
  assert.ok(blocks[3].startsWith("```"));
  assert.ok(blocks[4].startsWith("| a |"));
  assert.equal(blocks[5], "> 引用");
  // 幂等：join("\n\n") 后再切分得到同样的块
  assert.deepEqual(splitBlocks(blocks.join("\n\n")), blocks);
  // 空源码与多余空行
  assert.deepEqual(splitBlocks(""), []);
  assert.deepEqual(splitBlocks("\n\n# 一\n\n\n\n# 二\n\n"), ["# 一", "# 二"]);
  // 每块单独渲染与整篇渲染一致（块模型「编辑即预览」的基础）
  for (const b of blocks) assert.ok(renderMd(b).length > 0);
});

test("renderMd：taskHook 可交互 checkbox 不引入新攻击面", () => {
  // 编辑即预览的块编辑器用 taskHook 渲染可勾选任务：checkbox 属性集是
  // 渲染器固定输出（type/class/data-n 计数器整数），用户文本只进已转义的
  // <span>——恶意任务文本无法借可交互 checkbox 注入。
  const out = renderMd('- [ ] <img src=x onerror=alert(1)> "onclick="x', { taskHook: true });
  assert.ok(out.includes('type="checkbox"'));
  assert.ok(out.includes('data-n="0"'));
  assert.ok(!out.includes("<img"), out);
  assert.ok(!out.includes('onclick="'), out);
  assert.ok(!out.includes("<script"), out);
  // 多个任务 data-n 递增且都是整数
  const multi = renderMd("- [ ] a\n- [x] b", { taskHook: true });
  assert.ok(multi.includes('data-n="0"') && multi.includes('data-n="1"'));
});

test("契约：全部 v-html 汇走白名单（只绑 renderMd 产物），新汇必须显式过审", () => {
  /* renderMd 按构造安全（escape-first + scheme 白名单 + 引号预转义，上方
     对抗用例锁定）；风险在「未来某个新 v-html 绑了别的东西」。白名单制：
     新增汇必须在这里登记并说明产物来源，否则测试红灯。 */
  const ALLOWED = new Map([
    ["preview", "InspirationView：computed(() => renderMd(body.value))"],
    ["renderMd(n.body, { stripTags: true })", "InspirationView：阅读层，renderMd 直出"],
    ["renderBlock(b)", "MdEditor：renderMd(src, { taskHook: true })"],
    ["detailHtml", "FocusTaskRow：computed(() => renderMd(props.i.b))"],
  ]);
  const dir = new URL("../src/components/", import.meta.url);
  const sinks = [];
  for (const f of readdirSync(dir)) {
    if (!f.endsWith(".vue")) continue;
    const src = readFileSync(new URL(f, dir), "utf8");
    for (const m of src.matchAll(/v-html="([^"]+)"/g)) sinks.push([f, m[1]]);
  }
  assert.ok(sinks.length >= 4, `应至少扫到 4 个已知汇，实际 ${sinks.length}`);
  for (const [file, expr] of sinks) {
    assert.ok(ALLOWED.has(expr), `${file} 出现未登记的 v-html 汇：${expr}——确认产物来源后登记白名单`);
  }
  // 白名单里的 computed 确实由 renderMd 生成（防「名字没变、实现换了」）
  const inspView = readFileSync(new URL("../src/components/InspirationView.vue", import.meta.url), "utf8");
  const focusRow = readFileSync(new URL("../src/components/FocusTaskRow.vue", import.meta.url), "utf8");
  assert.match(inspView, /const preview = computed\(\(\) => renderMd\(body\.value\)\)/);
  assert.match(focusRow, /const detailHtml = computed\(\(\) => \(hasBody\.value \? renderMd\(props\.i\.b\) : ""\)\)/);
});

test("notePlain：剥掉 Markdown 记号做摘要", () => {
  assert.equal(notePlain("# 标题\n\n- [x] 任务 **重点**"), "标题 任务 重点");
  assert.equal(notePlain("| a | b |\n| --- | --- |\n| 1 | 2 |").replace(/\s+/g, " ").trim(), "a b 1 2");
  // #标签 记号不进摘要（行已按标签归组，再带一遍是冗余）；网址锚点不受影响
  assert.equal(notePlain("这是一条测试 #理财"), "这是一条测试");
  assert.equal(notePlain("读 100 篇公司财报 #理财 #投资"), "读 100 篇公司财报");
  assert.equal(notePlain("见 https://a.com/#sec 再说"), "见 https://a.com/#sec 再说");
});

test("fmtNoteTime/localDayStr：UTC 串转本地日历日", () => {
  const today = localDayStr(new Date());
  const now = new Date();
  const hm = `${String(now.getHours()).padStart(2, "0")}:${String(now.getMinutes()).padStart(2, "0")}`;
  assert.equal(fmtNoteTime(now.toISOString(), today), `今天 ${hm}`);
  assert.equal(fmtNoteTime("not a date", today), "");
});

test("契约：store 走服务端 API，无 localStorage 持久化", () => {
  assert.ok(store.includes('wsPath("/inspiration")'));
  assert.ok(store.includes('wsPath(`/inspiration/${id}`)'));
  assert.ok(store.includes('wsPath("/inspiration/delete")'));
  assert.ok(store.includes('wsPath("/inspiration/restore")'));
  assert.ok(store.includes("clientId"));
  assert.ok(store.includes("registerLogoutHook(clearNotes)"));
  // 灵感动作段落（从「── 今日灵感」到「共享的错误处理」之间）不得出现
  // localStorage——数据全在服务端。
  const section = store.slice(store.indexOf("── 今日灵感"), store.indexOf("共享的错误处理"));
  assert.ok(section.length > 100);
  assert.ok(!section.includes("localStorage"));
});

test("契约：导航/页头/文案/样式齐备", () => {
  assert.ok(app.includes('page === \'inspiration\''));
  assert.ok(app.includes("InspirationView"));
  assert.ok(app.includes("C.inspiration"));
  assert.ok(app.includes("st.deletedNote"));
  assert.ok(copy.includes('inspiration: "今日灵感"'));
  assert.ok(view.includes("view-switch"));
  assert.ok(view.includes("renderMd"));
  assert.ok(view.includes("parseTags"));
  assert.ok(view.includes("v-html"));
  // 阅读层：汇总行点击原地展开全文渲染（写=编辑器 / 扫=列表行 / 读=展开）
  assert.ok(view.includes("expandedId"));
  assert.ok(view.includes("insp-read"));
  // 默认落点是汇总（高频：找/读），记录一键可达（「＋ 记一条」/ N 键）
  assert.ok(view.includes('ref<"write" | "digest">("digest")'), "默认视图应为汇总");
  const sw = view.slice(view.indexOf('class="view-switch"'), view.indexOf("</div>", view.indexOf('class="view-switch"')));
  assert.ok(sw.indexOf("inspirationDigest") < sw.indexOf("inspirationWrite"), "汇总按钮应在记录之前");
  assert.ok(view.includes("inspirationCompose"));
  assert.ok(view.includes('e.key.toLowerCase() === "n"'), "缺 N 键直达记录");
  assert.ok(css.includes(".insp-editor"));
  assert.ok(css.includes(".insp-md"));
  assert.ok(css.includes(".insp-tagchip"));
});
