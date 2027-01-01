import { createRequire } from 'node:module';

// @nx/next's init requires @nx/devkit natively, which `vi.mock` cannot reach, so it would
// build the real project graph of a virtual tree. Stub the function where it is defined.
const projectGraph = createRequire(__filename)(
  'nx/src/project-graph/project-graph'
) as typeof import('nx/src/project-graph/project-graph');

vi.spyOn(projectGraph, 'createProjectGraphAsync').mockResolvedValue({
  nodes: {},
  dependencies: {}
});
