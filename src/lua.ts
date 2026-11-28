import {parser} from "./parser.js"
import {
  LRLanguage,
  LanguageSupport,
  indentNodeProp,
  foldNodeProp,
  foldInside,
  delimitedIndent,
  TreeIndentContext
} from "@codemirror/language"
import {SyntaxNode} from "@lezer/common"
import {styleTags, tags as t} from "@lezer/highlight"
import {CompletionSource} from "@codemirror/autocomplete"
import {luaKeywordCompletion, localCompletionSource, snippets} from "./complete.js"

// A block indents its body by one unit, and pulls the line that closes it back
// out again. Lua closes four different constructs with `end` and one with
// `until`, and `else` and `elseif` sit at the indentation of their `if`.
const closesBlock = /^\s*(end|else|elseif|until)\b/

function blockIndent(context: TreeIndentContext) {
  const base = context.lineIndent(context.node.from)
  return closesBlock.test(context.textAfter) ? base : base + context.unit
}

// A fold has to start on the line where the block opens, so it runs from the
// end of the header (`then`, `do`, the parameter list or `repeat`) to the
// keyword that closes the block. An `if` with `else` branches folds as one.
function foldBody(node: SyntaxNode) {
  const open = node.getChild("Block")?.prevSibling
  const close = node.lastChild?.name == "end" ? node.lastChild : node.getChild("until")
  if (!open || !close) return null
  return open.to < close.from ? {from: open.to, to: close.from} : null
}

const blockStatements =
  "IfStatement WhileStatement RepeatStatement DoStatement " +
  "ForNumericStatement ForGenericStatement " +
  "FunctionDeclaration LocalFunctionDeclaration FunctionExpression"

/// A language provider based on the Lezer Lua parser in this package,
/// extended with highlighting, folding and indentation information.
export const luaLanguage = LRLanguage.define({
  name: "lua",
  parser: parser.configure({
    props: [
      indentNodeProp.add({
        [blockStatements]: blockIndent,
        TableExpression: delimitedIndent({closing: "}"}),
        ArgList: delimitedIndent({closing: ")"}),
        ParamList: delimitedIndent({closing: ")"})
      }),
      foldNodeProp.add({
        [blockStatements]: foldBody,
        TableExpression: foldInside,
        ArgList: foldInside
      }),
      styleTags({
        "function local": t.definitionKeyword,
        "if then else elseif end do while repeat until for in": t.controlKeyword,
        "break goto return": t.controlKeyword,
        "and or not": t.logicOperator,
        nil: t.null,
        "true false": t.bool,
        Number: t.number,
        "String LongString": t.string,
        Comment: t.comment,
        Name: t.variableName,
        VariableDefinition: t.definition(t.variableName),
        PropertyName: t.propertyName,
        MethodName: t.function(t.propertyName),
        LabelName: t.labelName,
        AttributeName: t.modifier,
        "FunctionName/Name": t.function(t.definition(t.variableName)),
        "FunctionName/PropertyName": t.function(t.definition(t.propertyName)),
        "FunctionName/MethodName": t.function(t.definition(t.propertyName)),
        "CallExpression/Name": t.function(t.variableName),
        "CallExpression/MemberExpression/PropertyName": t.function(t.propertyName),
        Vararg: t.keyword,
        ArithOp: t.arithmeticOperator,
        BitOp: t.bitwiseOperator,
        CompareOp: t.compareOperator,
        ConcatOp: t.operator,
        LengthOp: t.operator,
        "=": t.definitionOperator,
        "( )": t.paren,
        "[ ]": t.squareBracket,
        "{ }": t.brace,
        "::": t.punctuation,
        ", ;": t.separator,
        ". :": t.derefOperator
      })
    ]
  }),
  languageData: {
    commentTokens: {line: "--", block: {open: "--[[", close: "]]"}},
    closeBrackets: {brackets: ["(", "[", "{", "'", '"']},
    indentOnInput: /^\s*(end|else|elseif|until|\})$/
  }
})

/// Autocompletion for Lua's keywords, snippets, globals and standard library
/// tables. It offers nothing inside strings and comments.
export const luaCompletion: CompletionSource = luaKeywordCompletion

/// Lua language support, with completion for keywords, snippets, the standard
/// library and the names declared in the file.
export function lua() {
  return new LanguageSupport(luaLanguage, [
    luaLanguage.data.of({autocomplete: luaKeywordCompletion}),
    luaLanguage.data.of({autocomplete: localCompletionSource})
  ])
}

export {parser, snippets, localCompletionSource}
