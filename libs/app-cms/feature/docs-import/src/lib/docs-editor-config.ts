import type { LexicalRichTextAdapter } from '@payloadcms/richtext-lexical';
import type { Payload } from 'payload';

/** The docs collection's own `content` editor, so converted markdown matches its features. */
export const docsEditorConfig = (
  payload: Payload
): LexicalRichTextAdapter['editorConfig'] => {
  const field = payload.collections['docs']?.config.fields.find(
    (candidate) => 'name' in candidate && candidate.name === 'content'
  );
  if (!field || !('editor' in field) || !field.editor) {
    throw new Error("The docs collection has no 'content' editor");
  }
  return (field.editor as LexicalRichTextAdapter).editorConfig;
};

/** The alert block's own `content` editor, which registers fewer features than the docs one. */
export const alertEditorConfig = (
  payload: Payload
): LexicalRichTextAdapter['editorConfig'] => {
  const block = payload.config.blocks?.find(
    (candidate) => candidate.slug === 'alert'
  );
  const field = block?.fields.find(
    (candidate) => 'name' in candidate && candidate.name === 'content'
  );
  if (!field || !('editor' in field) || !field.editor) {
    throw new Error("The alert block has no 'content' editor");
  }
  return (field.editor as LexicalRichTextAdapter).editorConfig;
};
