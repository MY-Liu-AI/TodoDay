import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

/* 任务 Markdown 正文契约（2026-12-04，migration 0019；同日二轮：编辑进页面）：
   - 任务 = 标题（一句话）+ 正文 b（Markdown 描述，可空，≤4000 字）；
   - 创建走 TaskDialog 弹框（快：标题/日期/优先级，不含正文）；
     编辑走 TaskEditView 整页（深：大标题 + 元信息 + MdEditor 大编辑器，
     返回/保存/删除回到来时页面）——「创建要快，编辑要深」；
   - 编辑入口：清单任务点击、日历议程点击、目标页里程碑任务「编辑」按钮
     （经 store 信号 requestTaskEdit），全部路由到 taskEditor 页；
   - 正文随 create/update 上送，409 回执携带最新任务（含 body）。 */

const store = readFileSync(new URL("../src/store.ts", import.meta.url), "utf8");
const app = readFileSync(new URL("../src/App.vue", import.meta.url), "utf8");
const copy = readFileSync(new URL("../src/copy.ts", import.meta.url), "utf8");
const dialog = readFileSync(new URL("../src/components/TaskDialog.vue", import.meta.url), "utf8");
const editView = readFileSync(new URL("../src/components/TaskEditView.vue", import.meta.url), "utf8");
const goals = readFileSync(new URL("../src/components/GoalsView.vue", import.meta.url), "utf8");
const mde = readFileSync(new URL("../src/components/MdEditor.vue", import.meta.url), "utf8");
const api = readFileSync(new URL("../src/api.ts", import.meta.url), "utf8");

test("WireTask/Item 携带正文 b，保存时上送", () => {
  assert.match(api, /b: string; \/\/ Markdown 正文/);
  assert.match(store, /b: string; \/\/ Markdown 正文/);
  assert.match(store, /b: w\.b \|\| ""/);
  // 创建与更新两条路径都上送 b
  const save = store.slice(store.indexOf("export async function saveTask"), store.indexOf("const snapshots"));
  assert.ok((save.match(/b: draft\.b \|\| ""/g) || []).length === 2, "create/update 都应上送 b");
});

test("编辑进整页 TaskEditView：MdEditor + 保存/返回/删除", () => {
  assert.match(editView, /<MdEditor v-model="body"/);
  assert.match(editView, /saveTask\(\{/);
  assert.match(editView, /removeTask\(props\.item\)/);
  assert.match(editView, /emit\('close'\)|emit\("close"\)/);
  assert.match(editView, /ctrl\.enter/);
  assert.match(copy, /taskEditBack: "返回"/);
  // App：编辑页分支在页面链最前，页头随之隐藏；弹框只承担新建
  assert.match(app, /<TaskEditView v-if="taskEditor"/);
  assert.match(app, /&& !taskEditor/);
  assert.match(app, /const taskEditor = ref<Item \| null>\(null\)/);
});

test("编辑入口全部路由到编辑页，不进弹框", () => {
  // 清单与日历的编辑入口 → taskEditor；目标页与番茄页经 requestTaskEdit 信号
  assert.match(app, /@edit="\(i\) => \(taskEditor = \{ \.\.\.i \}\)"/);
  assert.match(app, /taskEditor\.value = \{ \.\.\.i \}/);
  assert.match(goals, /requestTaskEdit\(t\.taskId\)/);
  const focusRow = readFileSync(new URL("../src/components/FocusTaskRow.vue", import.meta.url), "utf8");
  assert.match(focusRow, /requestTaskEdit\(i\.id\)/, "番茄页今日任务行应有「记一下」入口");
  assert.match(focusRow, /C\.taskEditTitle/);
  // 点击任务展开详情：正文渲染（renderMd escape-first），平时折叠
  assert.match(focusRow, /renderMd\(props\.i\.b\)/);
  assert.match(focusRow, /focus-task-detail/);
  assert.match(focusRow, /v-if="open && expandable"/);
  assert.match(store, /export function requestTaskEdit\(taskId: string\)/);
  // TaskDialog 回归新建专用：不再内嵌 MdEditor
  assert.ok(!dialog.includes("MdEditor"), "TaskDialog 不应再内嵌 MdEditor");
});

test("MdEditor 是「编辑即预览」块编辑器（无独立预览栏）", () => {
  // 块模型：splitBlocks 切块、渲染块 v-html、激活块 textarea、提交/取消
  assert.match(mde, /splitBlocks/);
  assert.match(mde, /renderMd\(src, \{ taskHook: true \}\)|renderMd\(b, \{ taskHook: true \}\)|renderMd\([^)]*\{ taskHook: true \}\)/);
  assert.match(mde, /v-html="renderBlock\(b\)"/);
  assert.match(mde, /class="mdlive-ta"/);
  assert.match(mde, /function commit\(/);
  assert.match(mde, /Escape/);
  // 工具栏 mousedown.prevent：防止点击工具栏时 textarea 失焦提交
  assert.ok((mde.match(/@mousedown\.prevent/g) || []).length >= 12, "工具栏按钮缺 mousedown.prevent");
  // 渲染态任务可勾选（taskHook + data-n 回写源码）
  assert.match(mde, /data\.n|dataset\.n/);
  // 不再有独立预览栏（编辑即预览）
  assert.ok(!mde.includes("insp-pv"), "不应再有独立预览栏");
  for (const act of ["mdAct('bold')", "mdLine('- [ ] ')", "mdBlock('table')"]) {
    assert.ok(mde.includes(act), `MdEditor 缺工具栏动作 ${act}`);
  }
});
