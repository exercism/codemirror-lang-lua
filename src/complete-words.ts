import {completeFromList} from "@codemirror/autocomplete"
import type {Completion, CompletionContext, CompletionResult, CompletionSource} from "@codemirror/autocomplete"

/// Works like `completeFromList`, for lists in which some labels are several
/// words. `completeFromList` counts every character of every label as part of
/// a word, so one label with a space makes it read `return fal` as a single
/// word, and it offers nothing. This source matches the last word on its own.
export function completeWords(list: readonly Completion[]): CompletionSource {
  let words: string[] = []
  for (const {label} of list) words = words.concat(/\s/.test(label) ? label.match(/\w+/g)! : label)
  const source = completeFromList(words) as (context: CompletionContext) => CompletionResult | null
  return (context) => {
    const result = source(context)
    if (!result) return null
    return {...result, options: list}
  }
}
