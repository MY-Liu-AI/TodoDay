<script setup lang="ts">
/* 任务编辑页（整页，非弹框）：标题/日期/优先级 + Markdown 正文大编辑器。
   所有「编辑既有任务」的入口（清单点击、日历议程、目标页里程碑任务）都
   跳到这里；「新建」仍走 TaskDialog 弹框（快：三个字段）——创建要快，
   编辑要深。保存/删除/返回都回到来时的页面（App 持有 taskEditor 状态，
   本组件只发 close）。Ctrl+Enter 保存。 */
import { ref } from "vue";
import { C } from "../copy";
import { saveTask, removeTask } from "../store";
import type { Item } from "../store";
import { dateValue } from "../lib/model.js";
import Icon from "./Icon.vue";
import MdEditor from "./MdEditor.vue";

const props = defineProps<{ item: Item }>();
const emit = defineEmits<{ close: [] }>();

const title = ref(props.item.t);
const date = ref(dateValue(props.item.due));
const priority = ref(props.item.p);
const body = ref(props.item.b || "");
const error = ref("");
const saving = ref(false);

async function save() {
  if (!title.value.trim()) {
    error.value = C.titleError;
    return;
  }
  const due = date.value ? +new Date(date.value + "T00:00:00") : 0;
  if (!Number.isFinite(due)) {
    error.value = C.dateError;
    return;
  }
  if (saving.value) return;
  saving.value = true;
  try {
    const ok = await saveTask({
      ...props.item,
      t: title.value.trim(),
      due,
      p: priority.value,
      b: body.value.trim(),
    });
    if (ok) emit("close");
  } finally {
    saving.value = false;
  }
}

async function del() {
  await removeTask(props.item);
  emit("close");
}
</script>

<template>
  <div class="taskedit" @keydown.ctrl.enter.prevent="save" @keydown.meta.enter.prevent="save">
    <div class="taskedit-bar">
      <button class="taskedit-back" @click="emit('close')">
        <Icon name="arrow" :size="14" />
        {{ C.taskEditBack }}
      </button>
      <span class="taskedit-title">{{ C.taskEditTitle }}</span>
      <span class="taskedit-spacer" />
      <button class="taskedit-del" @click="del">{{ C.deleteTask }}</button>
      <button class="primary-button" :disabled="saving" @click="save">{{ C.save }}</button>
    </div>

    <input
      v-model="title"
      class="taskedit-name"
      maxlength="240"
      :aria-label="C.taskName"
      :placeholder="C.titlePlaceholder"
      @input="error = ''"
    />
    <div class="taskedit-meta">
      <label>
        {{ C.date }}
        <input v-model="date" type="date" />
      </label>
      <label>
        {{ C.priority }}
        <select v-model="priority" :aria-label="C.priority">
          <option :value="3">{{ C.low }}</option>
          <option :value="2">{{ C.medium }}</option>
          <option :value="1">{{ C.high }}</option>
        </select>
      </label>
      <span class="taskedit-hint">{{ C.taskEditKbdHint }}</span>
    </div>
    <p v-if="error" role="alert" class="form-error">{{ error }}</p>

    <MdEditor v-model="body" :placeholder="C.taskBodyPlaceholder" />
  </div>
</template>
