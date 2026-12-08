const webpack = require('webpack');

// Absolute paths in `prependData`/`loadPaths` so the prepended imports resolve
// under both the legacy Sass API (Next 14) and the modern one (Next 16 / sass-loader 16).
const sassOptions = {
	includePaths: [__dirname],
	loadPaths: [__dirname],
	// Dart Sass warns about every `@import` and global built-in (both deprecated in
	// 3.0). The styles still use them everywhere (also via `prependData`), so keep
	// the build output readable until they are migrated.
	silenceDeprecations: ['import', 'global-builtin'],
	prependData: `
    @use "sass:math";
    @import "styles/mediaqueries";
    @import "styles/fonts";
  `,
};

const nextOptions = {
	typescript: {
		ignoreBuildErrors: true,
	},
	experimental: {
		scrollRestoration: true,
	},
	devIndicators: false,
	webpack: (config, ctx) => {
		config.module.rules.push({
			test: /\.(graphql|gql)$/,
			exclude: /node_modules/,
			loader: 'graphql-tag/loader',
		});
		config.module.rules.push({
			test: /\.svg$/i,
			issuer: /\.[jt]sx?$/,
			exclude: /node_modules/,
			use: ['@svgr/webpack'],
		});
		config.plugins.push(
			new webpack.DefinePlugin({
				__DEV__: process.env.NODE_ENV === 'development',
			}),
		);
		return config;
	},
	async redirects() {
		return [
			{
				source: '/riks',
				destination: '/',
				permanent: true,
			},
			{
				source: '/riks/:path*',
				destination: '/:path*',
				permanent: true,
			},
		];
	},
	async rewrites() {
		return [
			{
				source: '/riks',
				destination: '/',
			},
			{
				source: '/riks/:path*',
				destination: '/:path*',
			},
		];
	},
	async headers() {
		return [
			{
				source: '/fonts/:path*',
				headers: [{ key: 'Access-Control-Allow-Origin', value: '*' }],
			},
			{
				source: '/edit/:path*',
				headers: [{ key: 'Access-Control-Allow-Origin', value: '*' }],
			},
			{
				source: '/themes/:path*',
				headers: [{ key: 'Access-Control-Allow-Origin', value: '*' }],
			},
		];
	},
};

/**
 * @type {import('next').NextConfig}
 */
const config = { sassOptions, ...nextOptions };
module.exports = config;
