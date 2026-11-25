const path = require('path');
const fs = require('fs');
const { getDefaultConfig } = require('expo/metro-config');

/** @type {import('expo/metro-config').MetroConfig} */
const config = getDefaultConfig(__dirname);

const wsBrowserPath = path.resolve(__dirname, '../node_modules/ws/browser.js');
const sharedSrcDir = path.resolve(__dirname, '../shared/src');

const defaultResolveRequest = config.resolver.resolveRequest;
config.resolver.resolveRequest = (context, moduleName, platform) => {
  // Ensure `ws` (used by @supabase/realtime-js) resolves to its browser/RN shim
  // instead of Node's `ws/index.js` which requires Node's `stream` module.
  if (moduleName === 'ws') {
    return {
      filePath: wsBrowserPath,
      type: 'sourceFile',
    };
  }

  // Allow Metro to resolve TypeScript ESM `.js` relative imports inside @lead-finder/shared
  if (
    moduleName.startsWith('.') &&
    moduleName.endsWith('.js') &&
    context.originModulePath &&
    context.originModulePath.startsWith(sharedSrcDir)
  ) {
    const candidateTs = path.resolve(path.dirname(context.originModulePath), moduleName.replace(/\.js$/, '.ts'));
    if (fs.existsSync(candidateTs)) {
      return {
        filePath: candidateTs,
        type: 'sourceFile',
      };
    }
  }

  if (defaultResolveRequest) {
    return defaultResolveRequest(context, moduleName, platform);
  }
  return context.resolveRequest(context, moduleName, platform);
};

module.exports = config;
