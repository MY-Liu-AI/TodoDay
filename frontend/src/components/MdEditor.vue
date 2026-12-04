<script setup lang="ts">
/* Markdown 编辑器（编辑即预览）：文档永远是渲染态，点哪段改哪段。
   块模型——splitBlocks 把源码切成块（与 renderMd 同一边界规则），渲染块
   点击进入编辑（textarea 只装该块源码），失焦 / Ctrl+Enter 提交、Esc 取消；
   空块提交即删除；末尾「＋」起新块。任务 checkbox 在渲染态直接可勾
   （taskHook + data-n，回写该块源码）。
   不用 contenteditable：中文输入法合成事件下重渲染极易丢字；每块一个
   textarea，选区与 IME 都是浏览器原生行为。 */
import { computed, nextTick, ref } from "vue";
import { renderMd, splitBlocks } from "../lib/markdown.js";

const props = withDefaults(defineProps<{ modelValue: string; placeholder?: string }>(), {
  placeholder: "点击开始写…",
});
const emit = defineEmits<{ "update:modelValue": [string] }>();

const blocks = computed(() => splitBlocks(props.modelValue));
const activeIdx = ref<number | null>(null); // -1 = 末尾新块
const draft = ref("");
const taRef = ref<HTMLTextAreaElement | null>(null);

function renderBlock(src: string): string {
  return renderMd(src, { taskHook: true });
}

function activate(i: number) {
  if (activeIdx.value === i) return;
  commit();
  activeIdx.value = i;
  draft.value = i >= 0 ? blocks.value[i] : "";
  nextTick(() => {
    autoGrow();
    const ta = taRef.value;
    if (ta) {
      ta.focus();
      ta.setSelectionRange(ta.value.length, ta.value.length);
    }
  });
}
function commit() {
  const i = activeIdx.value;
  if (i === null) return;
  const bs = [...blocks.value];
  const cleaned = draft.value.replace(/[ \t\n]+$/g, ""); // 只收尾部空白，行首缩进是列表语义
  if (i === -1) {
    if (cleaned.trim()) bs.push(cleaned);
  } else if (!cleaned.trim()) {
    bs.splice(i, 1);
  } else {
    bs[i] = cleaned;
  }
  activeIdx.value = null;
  draft.value = "";
  emit("update:modelValue", bs.join("\n\n"));
}
function cancel() {
  activeIdx.value = null;
  draft.value = "";
}
function onKey(e: KeyboardEvent) {
  if (e.key === "Escape") {
    e.preventDefault();
    e.stopPropagation();
    cancel();
  }
  if ((e.ctrlKey || e.metaKey) && e.key === "Enter") {
    e.preventDefault();
    e.stopPropagation(); // 块内 Ctrl+Enter = 提交本块，不触发页面保存
    commit();
  }
}
function autoGrow() {
  const ta = taRef.value;
  if (ta) {
    ta.style.height = "0px";
    ta.style.height = ta.scrollHeight + "px";
  }
}

/* 渲染块点击：点在任务 checkbox 上 = 勾选回写；其余位置 = 进入编辑。 */
function onBlockClick(i: number, e: MouseEvent) {
  const el = e.target as HTMLElement;
  if (el.classList.contains("taskcb")) {
    const n = Number((el as HTMLInputElement).dataset.n);
    let k = -1;
    const bs = [...blocks.value];
    bs[i] = bs[i]
      .split("\n")
      .map((line) => {
        const m = line.match(/^(\s*(?:[-*+]|\d+[.)])\s+\[)([ xX])(\]\s+.*)$/);
        if (m) {
          k++;
          if (k === n) return m[1] + (m[2] === " " ? "x" : " ") + m[3];
        }
        return line;
      })
      .join("\n");
    emit("update:modelValue", bs.join("\n\n"));
    return;
  }
  if (el.tagName === "A") return; // 链接照常跳转，不进编辑
  activate(i);
}

/* ── 工具栏：作用于正在编辑的块 ── */
function focusRange(s: number, e: number) {
  nextTick(() => {
    const ta = taRef.value;
    if (!ta) return;
    ta.focus();
    ta.setSelectionRange(s, e);
    autoGrow();
  });
}
function mdAct(kind: string) {
  const ta = taRef.value;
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
  const sel = draft.value.slice(s, e) || a[2];
  draft.value = draft.value.slice(0, s) + a[0] + sel + a[1] + draft.value.slice(e);
  focusRange(s + a[0].length, s + a[0].length + sel.length);
}
function mdLine(prefix: string) {
  const ta = taRef.value;
  if (!ta) return;
  const s = ta.selectionStart,
    e = ta.selectionEnd;
  const ls = draft.value.lastIndexOf("\n", s - 1) + 1;
  const out = draft.value
    .slice(ls, e)
    .split("\n")
    .map((l) => (l.indexOf(prefix) === 0 ? l : prefix + l))
    .join("\n");
  draft.value = draft.value.slice(0, ls) + out + draft.value.slice(e);
  focusRange(ls, ls + out.length);
}
function mdBlock(kind: string) {
  if (activeIdx.value === null) {
    activate(-1);
    nextTick(() => mdBlock(kind));
    return;
  }
  const ta = taRef.value;
  if (!ta) return;
  const tpl =
    kind === "table" ? "\n| 列一 | 列二 | 列三 |\n| --- | --- | --- |\n|  |  |  |\n" : "\n```\n\n```\n";
  const s = ta.selectionStart;
  draft.value = draft.value.slice(0, s) + tpl + draft.value.slice(ta.selectionEnd);
  focusRange(s + tpl.length, s + tpl.length);
}
</script>

<template>
  <div class="mdlive">
    <div class="insp-mdbar" :class="{ 'is-idle': activeIdx === null }">
      <button @mousedown.prevent <button type="button" title="加粗 **" :disabled="activeIdx === null" @click="mdAct('bold')"><b>B</b></button>
      <button @mousedown.prevent <button type="button" title="斜体 *" :disabled="activeIdx === null" @click="mdAct('italic')"><i>I</i></button>
      <button @mousedown.prevent <button type="button" title="删除线 ~~" :disabled="activeIdx === null" @click="mdAct('del')"><s>S</s></button>
      <button @mousedown.prevent <button type="button" title="高亮 ==" :disabled="activeIdx === null" @click="mdAct('mark')">==</button>
      <span class="insp-sep" />
      <button @mousedown.prevent <button type="button" title="标题 ##" :disabled="activeIdx === null" @click="mdLine('## ')">H</button>
      <button @mousedown.prevent <button type="button" title="列表 -" :disabled="activeIdx === null" @click="mdLine('- ')">•</button>
      <button @mousedown.prevent <button type="button" title="任务 - [ ]" :disabled="activeIdx === null" @click="mdLine('- [ ] ')">☑</button>
      <button @mousedown.prevent <button type="button" title="引用 >" :disabled="activeIdx === null" @click="mdLine('> ')">❝</button>
      <span class="insp-sep" />
      <button @mousedown.prevent <button type="button" title="行内代码" :disabled="activeIdx === null" @click="mdAct('code')">&lt;/&gt;</button>
      <button @mousedown.prevent <button type="button" title="代码块" @click="mdBlock('code')">¶</button>
      <button @mousedown.prevent <button type="button" title="插入表格" @click="mdBlock('table')">⊞</button>
      <button @mousedown.prevent <button type="button" title="链接" :disabled="activeIdx === null" @click="mdAct('link')">🔗</button>
      <span class="mdlive-hint">{{ activeIdx === null ? "点击任意段落开始编辑" : "失焦 / Ctrl+Enter 完成 · Esc 取消" }}</span>
    </div>

    <div v-if="!blocks.length && activeIdx === null" class="mdlive-empty" @click="activate(-1)">
      {{ placeholder }}
    </div>

    <div v-for="(b, i) in blocks" :key="i" class="mdlive-block" :class="{ 'is-active': activeIdx === i }">
      <textarea
        v-if="activeIdx === i"
        ref="taRef"
        v-model="draft"
        class="mdlive-ta"
        rows="1"
        @input="autoGrow"
        @keydown="onKey"
        @blur="commit"
      />
      <!-- 渲染态：任务可勾选、链接可点，其余位置点击进入编辑 -->
      <div v-else class="insp-md" v-html="renderBlock(b)" @click="onBlockClick(i, $event)" />
    </div>

    <div v-if="activeIdx === -1" class="mdlive-block is-active">
      <textarea
        ref="taRef"
        v-model="draft"
        class="mdlive-ta"
        rows="1"
        :placeholder="placeholder"
        @input="autoGrow"
        @keydown="onKey"
        @blur="commit"
      />
    </div>
    <button v-else type="button" class="mdlive-add" @click="activate(-1)">＋ 添加段落</button>
  </div>
</template>
