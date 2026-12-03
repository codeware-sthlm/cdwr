import {
  type ProjectConfiguration,
  type TargetConfiguration,
  type Tree,
  formatFiles,
  joinPathFragments,
  readNxJson,
  updateNxJson,
  updateProjectConfiguration
} from '@nx/devkit';

import { findPayloadProjects } from '../../utils/find-payload-projects';
import { hasNxPayloadPlugin } from '../../utils/has-nx-payload-plugin';

const dxPrefix = 'Developer experience (DX)';

const dxOptionKeys = [
  'dxMongodbTargetName',
  'dxPostgresTargetName',
  'dxStartTargetName',
  'dxStopTargetName'
];

/**
 * The `dx:` targets the plugin inferred up to 4.x, as explicit targets
 */
export function createDxTargets(args: {
  projectName: string;
  projectRoot: string;
}): Record<string, TargetConfiguration> {
  const { projectName, projectRoot } = args;

  return {
    'dx:mongodb': {
      metadata: {
        description: `${dxPrefix} - Start a Mongo database in Docker container`,
        technologies: ['docker']
      },
      executor: 'nx:run-commands',
      options: {
        command: `(docker ps -q -f name=^mongodb-${projectName}$ | grep -q . || docker run --name mongodb-${projectName} --rm -d -p 27017:27017 mongo) && { n=0; until docker exec mongodb-${projectName} mongosh --quiet --eval "db.runCommand({ ping: 1 })" > /dev/null 2>&1; do n=$((n+1)); [ "$n" -lt 120 ] || { echo "mongodb-${projectName} not ready after 120s" >&2; exit 1; }; sleep 1; done; }`
      }
    },
    'dx:postgres': {
      metadata: {
        description: `${dxPrefix} - Start a Postgres database in Docker container`,
        technologies: ['docker']
      },
      executor: 'nx:run-commands',
      options: {
        // Next's layering: shared values in `.env`, personal ones in `.env.local`,
        // each read when it exists and the later winning. Without the password
        // the container exits at once, and `--rm` takes its log with it
        command: `(docker ps -q -f name=^postgres-${projectName}$ | grep -q . || docker run --name postgres-${projectName} --rm -d $(for f in ${projectRoot}/.env ${projectRoot}/.env.local; do [ -f "$f" ] && printf -- '--env-file %s ' "$f"; done) -p 5432:5432 postgres) && { n=0; until docker exec postgres-${projectName} pg_isready -q; do n=$((n+1)); [ "$n" -lt 120 ] || { echo "postgres-${projectName} not ready after 120s" >&2; exit 1; }; sleep 1; done; }`
      }
    },
    'dx:start': {
      metadata: {
        description: `${dxPrefix} - Start Payload admin application and Mongo and Postgres databases in Docker containers`,
        technologies: ['docker']
      },
      executor: 'nx:run-commands',
      options: {
        command: `docker compose -f ${projectRoot}/docker-compose.yml up -d`
      }
    },
    'dx:stop': {
      metadata: {
        description: `${dxPrefix} - Stop all Docker containers started by 'dx:start' target`,
        technologies: ['docker']
      },
      executor: 'nx:run-commands',
      options: {
        command: `docker compose -f ${projectRoot}/docker-compose.yml down`
      }
    }
  };
}

/**
 * Postgres 18 keeps its data in a version subdirectory, so the image refuses
 * the old `/var/lib/postgresql/data` mount. Only the generated lines are
 * rewritten, never a hand-edited service.
 */
export function updateComposePostgres(content: string): string {
  // A CRLF file matches too. Its line endings after the migration are the
  // workspace's Prettier `endOfLine`, as for every file formatFiles touches
  const image = /^([ \t]*)image: postgres[ \t]*(\r?)$/m;
  const mount = /^([ \t]*)- pgdata:\/var\/lib\/postgresql\/data[ \t]*(\r?)$/m;

  if (!image.test(content) || !mount.test(content)) {
    return content;
  }

  return content
    .replace(image, '$1image: postgres:18$2')
    .replace(mount, '$1- pgdata:/var/lib/postgresql$2');
}

function addDxTargets(tree: Tree, project: ProjectConfiguration) {
  const projectName = project.name;
  if (!projectName) {
    return;
  }
  const targets = createDxTargets({ projectName, projectRoot: project.root });

  const added: Array<string> = [];
  project.targets ??= {};
  for (const [name, target] of Object.entries(targets)) {
    if (!project.targets[name]) {
      project.targets[name] = target;
      added.push(name);
    }
  }

  if (added.length > 0) {
    updateProjectConfiguration(tree, projectName, project);
    console.log(
      `Added ${added.join(', ')} to '${projectName}', no longer inferred by @cdwr/nx-payload. Delete the ones you don't use.`
    );
  }
}

function updateComposeFile(tree: Tree, project: ProjectConfiguration) {
  const composePath = joinPathFragments(project.root, 'docker-compose.yml');
  if (!tree.exists(composePath)) {
    return;
  }

  const content = tree.read(composePath, 'utf-8') ?? '';
  const updated = updateComposePostgres(content);
  if (updated !== content) {
    tree.write(composePath, updated);
    console.log(`Updated '${composePath}' to postgres:18 and its data mount`);
    console.warn(
      `Postgres 18 doesn't read the data of an older Postgres in the 'pgdata' volume and starts on an empty database. To keep that data, dump it before upgrading, or pin the older image in '${composePath}'.`
    );
  }
}

function removeDxPluginOptions(tree: Tree) {
  const nxJson = readNxJson(tree);
  if (!nxJson?.plugins) {
    return;
  }

  let changed = false;
  for (const plugin of nxJson.plugins) {
    if (
      typeof plugin === 'string' ||
      plugin.plugin !== '@cdwr/nx-payload/plugin' ||
      !plugin.options ||
      typeof plugin.options !== 'object'
    ) {
      continue;
    }
    const options = plugin.options as Record<string, unknown>;
    for (const key of dxOptionKeys) {
      if (key in options) {
        delete options[key];
        changed = true;
      }
    }
  }

  if (changed) {
    updateNxJson(tree, nxJson);
  }
}

export default async function (tree: Tree) {
  // Without the plugin the targets were written to project.json by the
  // generator and stay there, but the compose file still needs Postgres 18
  const inferred = hasNxPayloadPlugin(tree);

  for (const project of findPayloadProjects(tree)) {
    if (inferred) {
      addDxTargets(tree, project);
    }
    updateComposeFile(tree, project);
  }

  if (inferred) {
    removeDxPluginOptions(tree);
  }

  await formatFiles(tree);
}
