import { samfalligheten } from '../samfalligheten';

// For `cdwr tenant apply-site --definition` and `snapshot`, which load the
// module once per run and read an object. Nothing imports it
export default samfalligheten();
