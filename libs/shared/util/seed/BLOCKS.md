# Add a block type to site definitions

Classify a new Payload layout block, so that a site definition can state it and the build catches a block nobody has classified.

Payload's layout blocks split in two. A new one has to be classified in [site-definition.ts](./src/lib/site-definition.ts):

| The block                          | Add it to                            | Also                                                                                                               |
| ---------------------------------- | ------------------------------------ | ------------------------------------------------------------------------------------------------------------------ |
| Points at another document         | `ReferencingBlock`                   | Write its `<X>BlockDefinition`, add it to `BlockDefinition`, and teach `resolveBlockReferences` how to resolve it. |
| Does not point at another document | `PlainBlockType`, by its `blockType` | Nothing. The definition type picks it up from the generated types automatically.                                   |

## Classify the block

1. Decide whether the block has a field that points at another document, such as a media file, a form or reusable content.
2. If it does, do all three in [site-definition.ts](./src/lib/site-definition.ts):

   1. Add its generated type to the `ReferencingBlock` union.
   2. Write its `<X>BlockDefinition` type, which replaces the document field with the reference a definition states, and add that type to the `BlockDefinition` union. Without it the block drops out of `PlainBlockDefinition` and nothing replaces it.
   3. Teach `resolveBlockReferences` how to resolve it.

   A block with a single document field uses `WithRef`:

   ```ts
   export type HeroBlockDefinition = WithRef<HeroBlock, 'media', MediaRef>;
   ```

3. If it does not, add its `blockType` to the `PlainBlockType` union in the same file:

   ```ts
   type PlainBlockType =
     | 'about'
     | 'block-gallery'
     // ...
     | 'tours';
   ```

## If you forget

Forgetting is a compile error, not a runtime surprise: `AssertEveryBlockClassified` fails the build and names the block.

Without that check, a new block that points at a document would land in `PlainBlockDefinition` by omission. A definition would then have to state a database id, and `resolveBlockReferences` would never resolve it.
