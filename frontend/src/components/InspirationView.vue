<script setup lang="ts">
/* 今日灵感页：记录（编辑器）/ 汇总 两视图（与目标/记账本同一套 view-switch，
   纯组件内状态、不持久化）。
   记录页只有编辑器：工具栏 + 大输入框 + 标签选择行 + 实时预览。标签不建
   字段，唯一数据源是正文 #标签（lib/markdown.js），点选胶囊即写入/移除
   正文，手写与点选完全等价。
   汇总页：统计 + 搜索 + 按标签分组；点条目载入编辑器继续改，行尾删除
   （全局 toast 可撤销）。数据全在服务端（client_id 幂等、version 乐观
   并发、软删 + 恢复），本组件不持久化任何东西到 localStorage。 */
import { computed, onMounted, onUnmounted, ref } from "vue";
import { C } from "../copy";
import { st, loadNotes, addNote, saveNote, removeNote, notify } from "../store";
import type { WireNote } from "../api";
import { TODAY } from "../lib/todo.js";
import { fmtNoteTime, localDayStr, notePlain, parseTags, renderMd } from "../lib/markdown.js";
import Icon from "./Icon.vue";

/* 默认落点是汇总（高频：找/读/扫），记录一键可达（「＋ 记一条」/ N 键）。 */
const view = ref<"write" | "digest">("digest");
const editingId = ref<number | null>(null);
const body = ref("");
const q = ref("");
const newTag = ref("");
const editorRef = ref<HTMLTextAreaElement | null>(null);
const saving = ref(false);
/* 汇总行的展开阅读：一次只展开一条（手风琴），点行切换，点编辑才进编辑器。 */
const expandedId = ref<number | null>(null);
/* lib/todo.js 的 TODAY 是本地零点毫秒时间戳（number）；这里统一转成本地
   YYYY-MM-DD 字符串，供 fmtNoteTime/本周口径使用。 */
const todayStr = localDayStr(new Date(TODAY));

onMounted(() => {
  loadNotes();
  window.addEventListener("keydown", onKey);
});
onUnmounted(() => window.removeEventListener("keydown", onKey));

/* N 键直达记录（与记账本 N 唤起记一笔同一套语法）；输入态不抢键。 */
function onKey(e: KeyboardEvent) {
  const el = e.target as HTMLElement | null;
  if (el && (el.tagName === "INPUT" || el.tagName === "TEXTAREA" || el.isContentEditable)) return;
  if (e.key.toLowerCase() === "n" && !e.ctrlKey && !e.metaKey && !e.altKey) {
    e.preventDefault();
    compose();
  }
}
function compose() {
  resetEditor();
  view.value = "write";
  requestAnimationFrame(() => editorRef.value?.focus());
}

/* ── 编辑器 ── */
const editing = computed(() =>
  editingId.value != null ? st.notes.find((n) => n.id === editingId.value) ?? null : null,
);
const preview = computed(() => renderMd(body.value));
const hasBody = computed(() => !!body.value.trim());

function loadNote(n: WireNote) {
  editingId.value = n.id;
  body.value = n.body;
  view.value = "write";
  requestAnimationFrame(() => editorRef.value?.focus());
}
function resetEditor() {
  editingId.value = null;
  body.value = "";
}
async function save() {
  const v = body.value.trim();
  if (!v) {
    notify(C.inspirationEmptyBody, "error");
    return;
  }
  if (saving.value) return;
  saving.value = true;
  try {
    const wasEditing = editingId.value;
    const ok =
      wasEditing != null
        ? await saveNote(wasEditing, v, editing.value?.version ?? 0)
        : await addNote(v);
    if (ok) {
      resetEditor();
      /* 编辑保存后跳回汇总并展开该条：写完立刻能读到成品，闭环。 */
      if (wasEditing != null) {
        view.value = "digest";
        expandedId.value = wasEditing;
      }
    }
  } finally {
    saving.value = false;
  }
}
async function delEditing() {
  const n = editing.value;
  if (!n) return;
  resetEditor();
  await removeNote(n);
}

/* ── 标签：胶囊 = 全部灵感里出现过的标签（按使用次数排序）+ 当前正文里
   刚写的新标签；点选写入/移除正文 #标签，与手写完全等价。 ── */
const bodyTags = computed(() => parseTags(body.value));
const allTagCount = computed(() => {
  const s = new Set<string>();
  for (const n of st.notes) for (const t of parseTags(n.body)) s.add(t);
  return s.size;
});
const tagChips = computed(() => {
  const cnt = new Map<string, number>();
  for (const n of st.notes) for (const t of parseTags(n.body)) cnt.set(t, (cnt.get(t) || 0) + 1);
  const tags = [...cnt.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], "zh")).map((e) => e[0]);
  for (const t of bodyTags.value) if (!tags.includes(t)) tags.unshift(t);
  return tags;
});
function toggleTag(t: string) {
  if (bodyTags.value.includes(t)) {
    const re = new RegExp("(^|[\\s（(])#" + t.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + "(?![\\p{L}\\p{N}_-])", "gmu");
    body.value = body.value
      .replace(re, "$1")
      .replace(/[ \t]{2,}/g, " ")
      .replace(/ +\n/g, "\n")
      .replace(/\n{3,}/g, "\n\n");
  } else {
    body.value = body.value.trimEnd() + (body.value.trim() ? " " : "") + "#" + t;
  }
}
function addNewTag() {
  const t = newTag.value.trim().replace(/^#+/, "").replace(/\s+/g, "");
  if (!t) return;
  if (!bodyTags.value.includes(t)) body.value = body.value.trimEnd() + (body.value.trim() ? " " : "") + "#" + t;
  newTag.value = "";
}

/* ── 工具栏：行内包裹 / 行首前缀（选区多行逐行加）/ 块插入 ── */
function focusRange(s: number, e: number) {
  requestAnimationFrame(() => {
    const ta = editorRef.value;
    if (!ta) return;
    ta.focus();
    ta.setSelectionRange(s, e);
  });
}
function mdAct(kind: string) {
  const ta = editorRef.value;
  if (!ta) return;
  const acts: Record<string, [string, string, string]> = {
    bold: ["**", "**", "加粗文字"],
    italic: ["*", "*", "斜体文字"],
    del: ["~~", "~~", "删除线"],
    mark: ["==", "==", "高亮"],
    code: ["`", "`", "代码"],
    link: ["[", "](https://)", "链接文字"],
  };
  const a = acts[kind];
  if (!a) return;
  const s = ta.selectionStart,
    e = ta.selectionEnd;
  const sel = body.value.slice(s, e) || a[2];
  body.value = body.value.slice(0, s) + a[0] + sel + a[1] + body.value.slice(e);
  focusRange(s + a[0].length, s + a[0].length + sel.length);
}
function mdLine(prefix: string) {
  const ta = editorRef.value;
  if (!ta) return;
  const s = ta.selectionStart,
    e = ta.selectionEnd;
  const ls = body.value.lastIndexOf("\n", s - 1) + 1;
  const out = body.value
    .slice(ls, e)
    .split("\n")
    .map((l) => (l.indexOf(prefix) === 0 ? l : prefix + l))
    .join("\n");
  body.value = body.value.slice(0, ls) + out + body.value.slice(e);
  focusRange(ls, ls + out.length);
}
function mdBlock(kind: string) {
  const ta = editorRef.value;
  if (!ta) return;
  const tpl =
    kind === "table" ? "\n| 列一 | 列二 | 列三 |\n| --- | --- | --- |\n|  |  |  |\n" : "\n```\n\n```\n";
  const s = ta.selectionStart;
  body.value = body.value.slice(0, s) + tpl + body.value.slice(ta.selectionEnd);
  focusRange(s + tpl.length, s + tpl.length);
}

/* ── 汇总：统计 + 搜索 + 按标签分组（组按条数排序，未标记垫底） ── */
function addDaysStr(s: string, n: number) {
  const d = new Date(s + "T00:00:00");
  d.setDate(d.getDate() + n);
  return localDayStr(d);
}
const weekCount = computed(() => {
  const from = addDaysStr(todayStr, -6);
  return st.notes.filter((n) => {
    const d = new Date(n.createdAt); // 服务端固定宽度 UTC 串，转本地日历日
    return !Number.isNaN(d.getTime()) && localDayStr(d) >= from;
  }).length;
});
const groups = computed(() => {
  const query = q.value.trim().toLowerCase();
  const list = st.notes.filter((n) => !query || n.body.toLowerCase().includes(query));
  const m = new Map<string, WireNote[]>();
  for (const n of list) {
    const ts = parseTags(n.body);
    for (const t of ts.length ? ts : [C.inspirationUntagged]) {
      if (!m.has(t)) m.set(t, []);
      m.get(t)!.push(n);
    }
  }
  return [...m.entries()].sort(
    (a, b) =>
      (a[0] === C.inspirationUntagged ? 1 : 0) - (b[0] === C.inspirationUntagged ? 1 : 0) ||
      b[1].length - a[1].length ||
      a[0].localeCompare(b[0], "zh"),
  );
});
const tpl = (s: string, n: number) => s.replace("{n}", String(n));
</script>

<template>
  <div class="insp-view">
    <div class="workspace-toolbar">
      <div class="view-switch" aria-label="inspiration" role="tablist">
        <button :class="view === 'digest' ? 'is-active' : ''" @click="view = 'digest'">{{ C.inspirationDigest }}</button>
        <button :class="view === 'write' ? 'is-active' : ''" @click="view = 'write'">{{ C.inspirationWrite }}</button>
      </div>
      <button v-if="view === 'digest'" class="primary-button" @click="compose">
        <Icon name="plus" :size="15" />
        {{ C.inspirationCompose }}
      </button>
    </div>

    <!-- 记录：只有编辑器 -->
    <section v-if="view === 'write'" class="insp-editor">
      <div class="insp-mdbar">
        <button title="加粗 **" @click="mdAct('bold')"><b>B</b></button>
        <button title="斜体 *" @click="mdAct('italic')"><i>I</i></button>
        <button title="删除线 ~~" @click="mdAct('del')"><s>S</s></button>
        <button title="高亮 ==" @click="mdAct('mark')">==</button>
        <span class="insp-sep" />
        <button title="标题 ##" @click="mdLine('## ')">H</button>
        <button title="列表 -" @click="mdLine('- ')">•</button>
        <button title="任务 - [ ]" @click="mdLine('- [ ] ')">☑</button>
        <button title="引用 >" @click="mdLine('> ')">❝</button>
        <span class="insp-sep" />
        <button title="行内代码" @click="mdAct('code')">&lt;/&gt;</button>
        <button title="代码块" @click="mdBlock('code')">¶</button>
        <button title="插入表格" @click="mdBlock('table')">⊞</button>
        <button title="链接" @click="mdAct('link')">🔗</button>
      </div>
      <textarea
        ref="editorRef"
        v-model="body"
        class="insp-ta"
        :placeholder="C.inspirationPlaceholder"
        @keydown.ctrl.enter.prevent="save"
        @keydown.meta.enter.prevent="save"
      />
      <div class="insp-tagrow">
        <span class="insp-hint">{{ C.inspirationTagsLabel }}</span>
        <button
          v-for="t in tagChips"
          :key="t"
          class="insp-tagchip"
          :class="{ 'is-sel': bodyTags.includes(t) }"
          :title="'#' + t"
          @click="toggleTag(t)"
        >
          {{ t }}
        </button>
        <input v-model="newTag" class="insp-newtag" :placeholder="C.inspirationNewTag" @keydown.enter.prevent="addNewTag" />
      </div>
      <div v-if="hasBody" class="insp-pv">
        <div class="insp-pvlabel">{{ C.inspirationPreview }}</div>
        <div class="insp-md insp-pvbody" v-html="preview" />
      </div>
      <div class="insp-edbar">
        <button class="primary-button" :disabled="saving" @click="save">
          {{ editing ? C.inspirationUpdate : C.inspirationSave }}
        </button>
        <button v-if="editing" class="secondary-button" @click="resetEditor">{{ C.inspirationCancelEdit }}</button>
        <button v-if="editing" class="secondary-button insp-danger" @click="delEditing">{{ C.inspirationDelete }}</button>
        <span class="insp-hint">{{ C.inspirationTagHint }}</span>
      </div>
    </section>

    <!-- 汇总 -->
    <section v-else class="insp-digest">
      <div v-if="st.notesLoadError" class="insp-loaderror">
        <span>{{ st.notesLoadError }}</span>
        <button class="secondary-button" @click="loadNotes(true)">{{ C.inspirationRetry }}</button>
      </div>
      <div class="insp-stats">
        <span class="insp-chip is-accent">{{ tpl(C.inspirationCountTpl, st.notes.length) }}</span>
        <span class="insp-chip">{{ tpl(C.inspirationWeekTpl, weekCount) }}</span>
        <span class="insp-chip">{{ tpl(C.inspirationTagCountTpl, allTagCount) }}</span>
      </div>
      <input v-model="q" class="insp-search" :placeholder="C.inspirationSearchPlaceholder" />
      <template v-if="groups.length">
        <div v-for="[t, arr] in groups" :key="t" class="insp-card">
          <h3>
            {{ t }}<span class="insp-hint">{{ tpl(C.inspirationCountTpl, arr.length) }}</span>
          </h3>
          <div v-for="n in arr" :key="n.id" class="insp-item" :class="{ 'is-open': expandedId === n.id }">
            <div class="insp-drow" :title="C.inspirationRowHint" @click="expandedId = expandedId === n.id ? null : n.id">
              <span class="insp-d">{{ fmtNoteTime(n.createdAt, todayStr) }}</span>
              <span class="insp-s">{{ notePlain(n.body).slice(0, 90) }}</span>
              <button class="insp-rowact" :title="C.inspirationEditRow" @click.stop="loadNote(n)">
                <Icon name="edit" :size="13" />
              </button>
              <button class="insp-rowact is-danger" :title="C.inspirationDelete" @click.stop="removeNote(n)">✕</button>
            </div>
            <!-- 阅读层：点击行原地展开全文渲染。stripTags——标签已在分组
                 标题上，阅读时不显示语法记号（编辑预览仍保留高亮反馈）。
                 渲染器 escape-first，见 lib/markdown.js。 -->
            <div v-if="expandedId === n.id" class="insp-md insp-read" v-html="renderMd(n.body, { stripTags: true })" />
          </div>
        </div>
      </template>
      <div v-else class="insp-empty">
        <p>{{ q ? C.inspirationNoMatch : C.inspirationEmptyDigest }}</p>
        <button v-if="!q" class="primary-button" @click="compose">
          <Icon name="plus" :size="15" />
          {{ C.inspirationEmptyCta }}
        </button>
      </div>
    </section>
  </div>
</template>
