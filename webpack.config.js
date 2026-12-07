const path = require('path');
const webpack = require('webpack');

module.exports = (env, argv) => {
  const isDev = argv && argv.mode === 'development';
  // Try to load terser-webpack-plugin only if installed; fall back to webpack default minimizer
  let TerserPlugin = null;
  try { TerserPlugin = require('terser-webpack-plugin'); } catch {}
  return {
    // Speed up repeated builds; cache lives under node_modules/.cache/webpack
    cache: { type: 'filesystem' },
    entry: {
      popup: ['./src/setPublicPath.ts', './src/popup/index.tsx'],
      // Build background as ESM-friendly bundle; still prepend publicPath shim for safety
      background: ['./src/setPublicPath.ts', './src/background.ts'],
      content: ['./src/setPublicPath.ts', './src/content/index.ts'],
      inpage: './src/inpage/index.ts',
      btcapi: './src/inpage/btcapi.ts',
    },
    output: {
      path: path.resolve(__dirname, 'dist'),
      filename: '[name].js',
      publicPath: '/', // set an explicit publicPath to avoid automatic detection in MV3 contexts
      clean: true,
    },
    resolve: {
      extensions: ['.ts', '.tsx', '.js'],
      fallback: {
        stream: require.resolve('stream-browserify'),
        buffer: require.resolve('buffer/'),
        process: require.resolve('process/browser'),
      },
    },
    module: {
      rules: [
        {
          // Import worker modules as raw strings (used to inline workers via Blob URLs)
          test: /\.worker\.js$/,
          type: 'asset/source',
        },
        {
          test: /\.tsx?$/,
          use: 'ts-loader',
          exclude: /node_modules/,
        },
      ],
    },
    plugins: [
      new webpack.ProvidePlugin({
        Buffer: ['buffer', 'Buffer'],
        process: ['process/browser'],
      }),
      // Force single-chunk output per build to avoid dynamic chunk loading in MV3 workers
      new webpack.optimize.LimitChunkCountPlugin({ maxChunks: 1 }),
    ],
    devServer: {
      static: [
        { directory: path.join(__dirname, 'public'), publicPath: '/' },
        { directory: path.join(__dirname, 'dist'), publicPath: '/dist' },
      ],
      devMiddleware: {
        writeToDisk: true,
      },
      // Disable dev client/ws injection; extension CSP blocks it and background has no window
      hot: false,
      liveReload: false,
      client: false,
      webSocketServer: false,
      open: '/App.html',
      historyApiFallback: {
        index: '/App.html',
      },
      port: 8080,
    },
    // No WebAssembly needed; keep experiments minimal for MV3 safety
    experiments: {},
    mode: isDev ? 'development' : 'production',
    devtool: isDev ? 'eval-cheap-module-source-map' : false,
    optimization: {
      minimize: !isDev,
      // If the plugin isn't installed, leave minimizer undefined to use webpack's default
      minimizer: (!isDev && TerserPlugin) ? [
        new TerserPlugin({
          parallel: true,
          extractComments: false,
          terserOptions: {
            compress: {
              drop_console: true,
              drop_debugger: true,
              pure_funcs: ['console.log','console.info','console.debug','console.trace','console.warn','console.error']
            },
          },
        })
      ] : undefined,
      splitChunks: false, // keep each entry as a single file to avoid chunk loading in MV3
      runtimeChunk: false,
      providedExports: true,
      usedExports: true // let Terser strip dead exports
    },
    performance: {
      hints: false
    }
  };
};
