import {syntaxTree} from "@codemirror/language"
import {
  Completion,
  CompletionContext,
  CompletionResult,
  CompletionSource,
  ifNotIn,
  snippetCompletion
} from "@codemirror/autocomplete"
import {SyntaxNode, Tree} from "@lezer/common"
import {EditorState} from "@codemirror/state"
import {completeWords} from "./complete-words"
import {onlyAtCursor} from "./typed-word"

/// Snippets for the constructs people type most: functions, conditionals,
/// loops, and the metatable pattern Lua uses in place of classes.
export const snippets: readonly Completion[] = [
  snippetCompletion("function ${name}(${params})\n\t${}\nend", {
    label: "function",
    detail: "definition",
    type: "keyword"
  }),
  snippetCompletion("local function ${name}(${params})\n\t${}\nend", {
    label: "local function",
    detail: "definition",
    type: "keyword"
  }),
  snippetCompletion("local ${name} = ${value}", {
    label: "local",
    detail: "declaration",
    type: "keyword"
  }),
  snippetCompletion("if ${condition} then\n\t${}\nend", {
    label: "if",
    detail: "block",
    type: "keyword"
  }),
  snippetCompletion("if ${condition} then\n\t${}\nelse\n\t${}\nend", {
    label: "if",
    detail: "/ else block",
    type: "keyword"
  }),
  snippetCompletion("elseif ${condition} then\n\t${}", {
    label: "elseif",
    detail: "branch",
    type: "keyword"
  }),
  snippetCompletion("for ${i} = ${1}, ${n} do\n\t${}\nend", {
    label: "for",
    detail: "numeric loop",
    type: "keyword"
  }),
  snippetCompletion("for ${i}, ${value} in ipairs(${list}) do\n\t${}\nend", {
    label: "for",
    detail: "ipairs loop",
    type: "keyword"
  }),
  snippetCompletion("for ${key}, ${value} in pairs(${table}) do\n\t${}\nend", {
    label: "for",
    detail: "pairs loop",
    type: "keyword"
  }),
  snippetCompletion("while ${condition} do\n\t${}\nend", {
    label: "while",
    detail: "loop",
    type: "keyword"
  }),
  snippetCompletion("repeat\n\t${}\nuntil ${condition}", {
    label: "repeat",
    detail: "loop",
    type: "keyword"
  }),
  snippetCompletion(
    "local ${Name} = {}\n${Name}.__index = ${Name}\n\nfunction ${Name}.new(${params})\n\tlocal self = setmetatable({}, ${Name})\n\t${}\n\treturn self\nend",
    {label: "class", detail: "metatable", type: "keyword"}
  )
]

const keywords = (
  "and break do else elseif end false for function goto if in local nil not or repeat return then true until while"
)
  .split(" ")
  .map(label => ({label, type: "keyword"}))

const globals = [
  "assert", "collectgarbage", "dofile", "error", "getmetatable", "ipairs", "load",
  "loadstring", "next", "pairs", "pcall", "print", "rawequal", "rawget", "rawlen",
  "rawset", "require", "select", "setmetatable", "tonumber", "tostring", "type",
  "unpack", "xpcall", "warn"
].map(label => ({label, type: "function"}))

const constants = ["_G", "_VERSION"].map(label => ({label, type: "variable"}))

function members(names: string, type = "function") {
  return names.split(" ").map(label => ({label, type}))
}

// The standard library tables of Lua 5.4. These are offered after `string.`,
// `math.` and so on, and the string functions are also offered after `s:`,
// because a method call on a string is the most common `:` in small programs.
const library: {[table: string]: Completion[]} = {
  string: members("byte char dump find format gmatch gsub len lower match pack packsize rep reverse sub unpack upper"),
  table: members("concat insert move pack remove sort unpack"),
  math: [
    ...members("abs acos asin atan ceil cos deg exp floor fmod log max min modf rad random randomseed sin sqrt tan tointeger type ult"),
    ...members("huge maxinteger mininteger pi", "constant")
  ],
  io: [
    ...members("close flush input lines open output popen read tmpfile type write"),
    ...members("stderr stdin stdout", "constant")
  ],
  os: members("clock date difftime execute exit getenv remove rename setlocale time tmpname"),
  coroutine: members("close create isyieldable resume running status wrap yield"),
  utf8: [...members("char codes codepoint len offset"), ...members("charpattern", "constant")],
  debug: members("debug gethook getinfo getlocal getmetatable getregistry getupvalue getuservalue sethook setlocal setmetatable setupvalue setuservalue traceback upvalueid upvaluejoin"),
  package: members("config cpath loaded loadlib path preload searchers searchpath", "property")
}

const libraryTables = Object.keys(library).map(label => ({label, type: "namespace"}))

// Nothing is offered inside these nodes. A VariableDefinition, a label or an
// attribute is a new name being typed, and after a `.` or `:` the member
// source below takes over.
const dontComplete = [
  "String", "LongString", "Comment",
  "VariableDefinition", "LabelName", "AttributeName",
  "PropertyName", "MethodName", "FunctionName"
]

/// Keywords, snippets, global functions and the standard library tables.
export const luaKeywordCompletion: CompletionSource = ifNotIn(
  dontComplete,
  completeWords([...snippets, ...keywords, ...globals, ...libraryTables, ...constants])
)

interface Definition {
  label: string
  type: string
  // Where the name is written, so the word being typed is not offered as a
  // completion of itself.
  at: number
  // The name can be used from `from` up to `to`.
  from: number
  to: number
}

interface FileNames {
  definitions: Definition[]
  // Fields declared on a table in this file, such as `M.add` from
  // `function M.add(a, b)`, keyed by the table's name.
  fields: Map<string, Map<string, string>>
}

const cache = new WeakMap<Tree, FileNames>()

function text(state: EditorState, node: SyntaxNode) {
  return state.sliceDoc(node.from, node.to)
}

// A local declared in a block lasts until the block ends. The block node
// stops at its last statement, so the scope runs on to whatever closes it
// (`end`, `else`, `until`), which also covers a cursor in trailing blank
// lines. The body of a `repeat` is still in scope in its `until` condition.
function blockEnd(block: SyntaxNode, state: EditorState) {
  const parent = block.parent
  if (!parent || parent.name == "Chunk") return state.doc.length
  if (parent.name == "RepeatStatement") return parent.to
  return block.nextSibling ? block.nextSibling.from : parent.to
}

// The end of a function or loop body, which is where its `end` keyword
// starts. While the closing `end` is still missing, that is the node's end.
function bodyEnd(node: SyntaxNode) {
  const last = node.lastChild
  return last && last.name == "end" ? last.from : node.to
}

function addField(names: FileNames, table: string, field: string, type: string) {
  let fields = names.fields.get(table)
  if (!fields) names.fields.set(table, (fields = new Map()))
  if (!fields.has(field)) fields.set(field, type)
}

function addTableFields(names: FileNames, state: EditorState, table: string, value: SyntaxNode | null) {
  if (!value || value.name != "TableExpression") return
  for (const prop of value.getChildren("Property")) {
    const key = prop.firstChild
    if (key?.name != "PropertyName") continue
    const isFunction = prop.lastChild?.name == "FunctionExpression"
    addField(names, table, text(state, key), isFunction ? "function" : "property")
  }
}

// Pairs each target of `a, b = x, y` or `local a, b = x, y` with its value.
function targetsAndValues(node: SyntaxNode, target: string) {
  const targets: SyntaxNode[] = [], values: SyntaxNode[] = []
  let afterEquals = false
  for (let child = node.firstChild; child; child = child.nextSibling) {
    if (child.name == "=") afterEquals = true
    else if (afterEquals) {
      if (child.name != ",") values.push(child)
    } else if (child.name == target) targets.push(child)
  }
  return targets.map((t, i) => [t, values[i] ?? null] as const)
}

function gather(state: EditorState, tree: Tree): FileNames {
  const cached = cache.get(tree)
  if (cached) return cached
  const names: FileNames = {definitions: [], fields: new Map()}
  const end = state.doc.length
  const def = (node: SyntaxNode, type: string, from: number, to: number) =>
    names.definitions.push({label: text(state, node), type, at: node.from, from, to})

  tree.iterate({
    enter: ref => {
      const node = ref.node
      switch (node.name) {
        case "LocalStatement": {
          const block = node.parent
          if (!block) break
          const scopeEnd = blockEnd(block, state)
          for (const [attrib, value] of targetsAndValues(node, "AttribName")) {
            const name = attrib.getChild("VariableDefinition")
            if (!name) continue
            const isFunction = value?.name == "FunctionExpression"
            // `local x = x + 1` reads the outer x, so the new one starts
            // after the statement.
            def(name, isFunction ? "function" : "variable", node.to, scopeEnd)
            addTableFields(names, state, text(state, name), value)
          }
          break
        }
        case "LocalFunctionDeclaration": {
          const name = node.getChild("VariableDefinition")
          // A local function can call itself, so it is in scope from its name.
          if (name && node.parent) def(name, "function", name.to, blockEnd(node.parent, state))
          break
        }
        case "FunctionDeclaration": {
          const fname = node.getChild("FunctionName")
          const table = fname?.firstChild
          if (!fname || !table) break
          const field = table.nextSibling?.nextSibling
          if (!field) def(table, "function", 0, end)
          else if (field.nextSibling == null) {
            addField(names, text(state, table), text(state, field), field.name == "MethodName" ? "method" : "function")
          }
          break
        }
        case "AssignStatement": {
          for (const [target, value] of targetsAndValues(node, "Name")) {
            const isFunction = value?.name == "FunctionExpression"
            def(target, isFunction ? "function" : "variable", 0, end)
            addTableFields(names, state, text(state, target), value)
          }
          for (const target of node.getChildren("MemberExpression")) {
            const table = target.firstChild, field = target.lastChild
            if (table?.name != "Name" || field?.name != "PropertyName") continue
            // `self.balance = 0` inside `function Account:open()` is a field of Account.
            const owner = text(state, table) == "self" ? selfTable(state, node) : text(state, table)
            if (owner) addField(names, owner, text(state, field), "property")
          }
          break
        }
        case "ParamList": {
          const fn = node.parent
          if (!fn) break
          const scopeEnd = bodyEnd(fn)
          for (const param of node.getChildren("VariableDefinition")) def(param, "variable", node.to, scopeEnd)
          if (fn.getChild("FunctionName")?.getChild(":"))
            names.definitions.push({label: "self", type: "variable", at: -1, from: node.to, to: scopeEnd})
          break
        }
        case "ForNumericStatement":
        case "ForGenericStatement": {
          const doKeyword = node.getChild("do")
          if (!doKeyword) break
          const scopeEnd = bodyEnd(node)
          for (const name of node.getChildren("VariableDefinition")) def(name, "variable", doKeyword.to, scopeEnd)
          break
        }
      }
    }
  })
  cache.set(tree, names)
  return names
}

const identifier = /^[a-zA-Z_\u{80}-\u{10ffff}][a-zA-Z_0-9\u{80}-\u{10ffff}]*$/u

function inStringOrComment(node: SyntaxNode | null) {
  for (; node; node = node.parent)
    if (node.name == "String" || node.name == "LongString" || node.name == "Comment") return true
  return false
}

// Inside `function M:add()` or `function M.add()`, `self` stands for M.
function selfTable(state: EditorState, node: SyntaxNode | null) {
  for (; node; node = node.parent) {
    if (node.name != "FunctionDeclaration") continue
    const fname = node.getChild("FunctionName")
    if (fname && fname.firstChild && fname.firstChild.nextSibling) return text(state, fname.firstChild)
  }
  return null
}

function completeMember(context: CompletionContext, names: FileNames, inner: SyntaxNode): CompletionResult | null {
  const match = context.matchBefore(/(?:^|[^.:\w\u{80}-\u{10ffff}])([a-zA-Z_][\w]*)\s*([.:])\s*\w*$/u)
  if (!match) return null
  const [, receiver, operator] = /([a-zA-Z_]\w*)\s*([.:])\s*\w*$/.exec(match.text)!
  const word = context.matchBefore(/\w*$/)!
  // Naming a new field in `function M.add` is not a place to suggest names.
  if (inner.parent?.name == "FunctionName" && inner.name != "Name") return null

  const table = receiver == "self" ? selfTable(context.state, inner) : receiver
  const options: Completion[] = []
  const seen = new Set<string>()
  const add = (option: Completion) => {
    if (seen.has(option.label)) return
    seen.add(option.label)
    options.push(option)
  }
  const declared = table ? names.fields.get(table) : undefined
  if (declared) for (const [label, type] of declared)
    if (!onlyAtCursor(context, label)) add({label, type})
  if (operator == "." && library[receiver]) library[receiver].forEach(add)
  if (operator == ":" && !library[receiver]) library.string.forEach(option => add({...option, detail: "string"}))
  if (!options.length) return null
  return {from: word.from, options, validFor: /^\w*$/}
}

/// Completes the names declared in the file. A local is offered from the
/// end of its declaration to the end of its block, a parameter inside its
/// function and a loop variable inside its loop. Globals and global
/// functions are offered everywhere. After `name.` or `name:` it offers the
/// fields declared on that table, or the standard library's members.
export const localCompletionSource: CompletionSource = context => {
  const tree = syntaxTree(context.state)
  const inner = tree.resolveInner(context.pos, -1)
  if (inStringOrComment(inner)) return null
  const names = gather(context.state, tree)

  const member = completeMember(context, names, inner)
  if (member) return member
  if (dontComplete.indexOf(inner.name) > -1) return null
  if (context.matchBefore(/[.:]\s*\w*$/)) return null

  const word = context.matchBefore(/[a-zA-Z_\u{80}-\u{10ffff}][\w\u{80}-\u{10ffff}]*$/u)
  if (!word && !context.explicit) return null

  const options: Completion[] = []
  const seen = new Set<string>()
  // Later definitions are closer to the cursor, so they win on a name clash.
  for (let i = names.definitions.length - 1; i >= 0; i--) {
    const d = names.definitions[i]
    if (d.from > context.pos || d.to < context.pos || seen.has(d.label)) continue
    if (word && d.at == word.from) continue
    seen.add(d.label)
    options.push({label: d.label, type: d.type})
  }
  return {from: word ? word.from : context.pos, options, validFor: identifier}
}
