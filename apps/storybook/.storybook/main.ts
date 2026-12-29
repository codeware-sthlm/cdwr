import type { StorybookConfig } from '@storybook/react-vite';
import tailwindcss from '@tailwindcss/vite';
import remarkGfm from 'remark-gfm';
import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

// These options were migrated by @nx/storybook:convert-to-inferred from the project.json file.
const configValues = { default: {}, ci: {} };

// Determine the correct configValue to use based on the configuration
const nxConfiguration = process.env.NX_TASK_TARGET_CONFIGURATION ?? 'default';

const options = {
  ...configValues.default,
  ...(configValues[nxConfiguration] ?? {})
};

const config: StorybookConfig = {
  stories: [
    '../src/**/*.mdx',
    '../src/**/*.stories.@(ts|tsx)',
    {
      directory: '../../../libs/app-cms/ui/auth/',
      files: '**/*.@(mdx|stories.@(ts|tsx))'
    },
    {
      directory: '../../../libs/app-cms/ui/dashboard/',
      files: '**/*.@(mdx|stories.@(ts|tsx))'
    },
    {
      directory: '../../../libs/app-cms/ui/domains/',
      files: '**/*.@(mdx|stories.@(ts|tsx))'
    },
    {
      directory: '../../../libs/app-cms/ui/provisioning/',
      files: '**/*.@(mdx|stories.@(ts|tsx))'
    },
    {
      directory: '../../../libs/app-cms/ui/submissions/',
      files: '**/*.@(mdx|stories.@(ts|tsx))'
    },
    {
      directory: '../../../libs/app-cms/ui/tour-signups/',
      files: '**/*.@(mdx|stories.@(ts|tsx))'
    },
    {
      // Email templates preview here too — they are pure render functions, and
      // the stories frame their markup so the app's styles cannot touch it
      directory: '../../../libs/app-cms/util/email/',
      files: '**/*.@(mdx|stories.@(ts|tsx))'
    },
    {
      directory: '../../../libs/shared/ui/',
      files: '**/*.@(mdx|stories.@(ts|tsx))'
    }
  ],
  // The admin's block images, which the block gallery's cards show
  staticDirs: [{ from: '../../cms/public/blocks', to: '/blocks' }],
  addons: [
    getAbsolutePath('@chromatic-com/storybook'),
    getAbsolutePath('@storybook/addon-a11y'),
    {
      name: getAbsolutePath('@storybook/addon-docs'),
      options: {
        mdxPluginOptions: {
          mdxCompileOptions: {
            remarkPlugins: [remarkGfm]
          }
        }
      }
    },
    getAbsolutePath('@storybook/addon-vitest')
  ],
  framework: {
    name: getAbsolutePath('@storybook/react-vite'),
    options: {}
  },
  docs: {
    docsMode: false // Enable canvas mode with interactions
  },
  async viteFinal(config) {
    config.plugins = [...(config.plugins ?? []), tailwindcss()];
    config.resolve = { ...config.resolve, tsconfigPaths: true };
    // Story files live outside Storybook's project root so Vite can't
    // auto-discover React as a CJS dep to pre-bundle. Force it explicitly.
    config.optimizeDeps = {
      ...config.optimizeDeps,
      include: [...(config.optimizeDeps?.include ?? []), 'react', 'react-dom']
    };
    return config;
  },
  storySorts: [
    {
      order: [
        'Introduction',
        'Theme',
        'Shadcn',
        'Shared UI',
        'CMS Renderer',
        'cms-renderer',
        'app-cms',
        '*'
      ]
    }
  ]
};

export default config;

/**
 * This function is used to resolve the absolute path of a package.
 * It is needed in projects that are set up within a monorepo.
 */
function getAbsolutePath(value: string): any {
  return dirname(fileURLToPath(import.meta.resolve(`${value}/package.json`)));
}
