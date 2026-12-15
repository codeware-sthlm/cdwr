import type { StorybookConfig } from '@storybook/react-vite';
import tailwindcss from '@tailwindcss/vite';
import remarkGfm from 'remark-gfm';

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
    '@chromatic-com/storybook',
    '@storybook/addon-a11y',
    {
      name: '@storybook/addon-docs',
      options: {
        mdxPluginOptions: {
          mdxCompileOptions: {
            remarkPlugins: [remarkGfm]
          }
        }
      }
    },
    '@storybook/addon-vitest'
  ],
  framework: {
    name: '@storybook/react-vite',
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
  }
};

export default config;
