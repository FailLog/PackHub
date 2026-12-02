const esbuild = require('esbuild');

esbuild.buildSync({
  entryPoints: ['ui/fluent-entry.js'],
  outfile: 'ui/fluent.js',
  bundle: true,
  minify: true,
  format: 'iife',
  target: 'chrome134'
});
