// The `‸` in each snippet of code marks the cursor.

import {test} from "node:test"
import assert from "node:assert"
import {EditorState} from "@codemirror/state"
import {ensureSyntaxTree} from "@codemirror/language"
import {CompletionContext} from "@codemirror/autocomplete"
import type {Completion, CompletionResult, CompletionSource} from "@codemirror/autocomplete"
import {lua} from "../dist/index.js"

async function optionsAt(code: string) {
  const pos = code.indexOf("‸")
  const doc = code.slice(0, pos) + code.slice(pos + 1)
  const created = EditorState.create({ doc, selection: {anchor: pos}, extensions: [lua()] })
  // A busy machine can stop the first parse early, so finish it.
  ensureSyntaxTree(created, doc.length, 5000)
  const state = created.update({}).state
  const found: {option: Completion; from: number}[] = []
  for (const source of state.languageDataAt<CompletionSource>("autocomplete", pos)) {
    const result = (await source(new CompletionContext(state, pos, false))) as CompletionResult | null
    if (result) for (const option of result.options) found.push({option, from: result.from})
  }
  return {state, pos, found}
}

test("a word is completed after another word and a space", async () => {
  const {state, pos, found} = await optionsAt("function f()\n  return fal‸\nend")
  const typed = found.filter(({option}) => option.label == "false").map(({from}) => state.sliceDoc(from, pos))
  assert.deepEqual(typed, ["fal"])
})

test("a snippet of several words is offered after its first word", async () => {
  const {found} = await optionsAt("local‸")
  assert.ok(found.some(({option}) => option.label == "local function"))
})
