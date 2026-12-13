/** Every filename a definition points at, hero images and blocks alike */
export const referencedFiles = (definition: unknown): Array<string> =>
  [...JSON.stringify(definition).matchAll(/"lookupFilename":"([^"]+)"/g)].map(
    ([, filename]) => filename as string
  );
