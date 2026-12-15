import { regions } from '/lib/region';
export { default, getStaticProps } from '/pages';

export async function getStaticPaths() {
	const paths = regions.map(({ slug }) => ({ params: { region: slug } }));
	console.log(paths);
	return {
		paths,
		fallback: 'blocking',
	};
}
