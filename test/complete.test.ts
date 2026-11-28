// These check which options the completion offers at a given place. The `|`
// in each snippet marks the cursor.

import {test} from "node:test"
import assert from "node:assert"
import {lua} from "../dist/index.js"
import {EditorState} from "@codemirror/state"
import {ensureSyntaxTree} from "@codemirror/language"
import {CompletionContext} from "@codemirror/autocomplete"
import type {CompletionResult, CompletionSource} from "@codemirror/autocomplete"

function complete(code: string, explicit = false) {
  const pos = code.indexOf("|")
  const doc = code.slice(0, pos) + code.slice(pos + 1)
  const state = EditorState.create({doc, selection: {anchor: pos}, extensions: [lua()]})
  // EditorState.create only parses for a short time. Finish the parse so a
  // slow machine never sees half a tree.
  ensureSyntaxTree(state, state.doc.length, 1e9)
  const context = new CompletionContext(state, pos, explicit)
  const sources = state.languageDataAt<CompletionSource>("autocomplete", pos)
  const labels: string[] = []
  for (const source of sources) {
    const result = source(context) as CompletionResult | null
    if (result) for (const option of result.options) labels.push(option.label)
  }
  return labels
}

function offers(code: string, ...labels: string[]) {
  const found = complete(code)
  for (const label of labels) assert.ok(found.includes(label), `${label} not offered in ${JSON.stringify(code)}: ${found.join(", ")}`)
}

function omits(code: string, ...labels: string[]) {
  const found = complete(code)
  for (const label of labels) assert.ok(!found.includes(label), `${label} offered in ${JSON.stringify(code)}`)
}

test("keywords, snippets and globals are offered", () => {
  offers("wh|", "while")
  offers("pr|", "print")
  offers("ip|", "ipairs")
  offers("st|", "string")
  const found = complete("fo|")
  assert.ok(found.filter(l => l == "for").length >= 3, "expected the for keyword and its snippets")
})

test("nothing is offered inside strings or comments", () => {
  assert.deepEqual(complete('local s = "pr|"'), [])
  assert.deepEqual(complete("-- pr|"), [])
  assert.deepEqual(complete("--[[ pr| ]]"), [])
  assert.deepEqual(complete("local s = [[pr|]]"), [])
})

test("nothing is offered while naming a new local", () => {
  assert.deepEqual(complete("local wh|"), [])
  assert.deepEqual(complete("function f(wh|) end"), [])
})

test("a local is offered after its declaration and inside its block", () => {
  offers("local count = 0\nco|", "count")
  omits("co|\nlocal count = 0", "count")
  offers("do\n  local inner = 1\n  in|\nend", "inner")
  omits("do\n  local inner = 1\nend\nin|", "inner")
})

test("a local in one branch of an if is not offered in the next", () => {
  omits("if a then\n  local only = 1\nelse\n  on|\nend", "only")
  offers("if a then\n  local only = 1\n  on|\nend", "only")
})

test("a local declared in a repeat body is offered in its until condition", () => {
  offers("repeat\n  local finished = f()\nuntil fin|", "finished")
})

test("parameters are offered inside their function only", () => {
  offers("function add(left, right)\n  return le|\nend", "left")
  omits("function add(left, right)\nend\nle|", "left")
  offers("local f = function(value) return va| end", "value")
})

test("a parameter is offered in an empty function body", () => {
  const found = complete("function f(value)\n  |\nend", true)
  assert.ok(found.includes("value"))
})

test("loop variables are offered inside the loop only", () => {
  offers("for index = 1, 10 do\n  print(in|)\nend", "index")
  offers("for key, value in pairs(t) do\n  va|\nend", "value")
  omits("for key, value in pairs(t) do\nend\nva|", "value")
})

test("global functions and globals are offered everywhere", () => {
  offers("x = hel|\nfunction helper() end", "helper")
  offers("total = 0\nfunction f()\n  to|\nend", "total")
})

test("a local function can call itself", () => {
  offers("local function walk(n)\n  return wa|(n - 1)\nend", "walk")
})

test("self is offered inside a method", () => {
  offers("function Account:deposit(amount)\n  se|\nend", "self")
  omits("function deposit(amount)\n  se|\nend", "self")
})

test("standard library members are offered after their table", () => {
  offers("string.fo|", "format")
  offers("local x = math.|", "floor", "pi")
  offers("table.|", "insert", "concat")
  omits("table.|", "format", "while")
})

test("string methods are offered after a colon", () => {
  offers("local s = name:up|", "upper")
  offers("s:|", "gsub", "sub")
})

test("fields declared in the file are offered after their table", () => {
  const code = "local M = { size = 0 }\nfunction M.add(a, b) end\nfunction M:reset() end\nM.limit = 10\nM.|"
  offers(code, "size", "add", "reset", "limit")
})

test("fields of the table are offered after self in a method", () => {
  offers("local Stack = {}\nfunction Stack:push(x) end\nfunction Stack:pop()\n  self:|\nend", "push", "pop")
  offers("local Account = {}\nfunction Account:open()\n  self.balance = 0\nend\nfunction Account:show()\n  return self.|\nend", "balance", "open")
})

test("a name is not offered as a completion of itself", () => {
  omits("unique|", "unique")
})
