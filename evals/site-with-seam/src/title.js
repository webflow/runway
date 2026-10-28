// On a phone the hero's title is set as large as its longest word allows, so it fills the width
// whatever the copy says. Once the fonts are in, since they change what fits, and again on a
// resize.
const phone = matchMedia('(max-width: 640px)');

function fit(title) {
	title.style.fontSize = '';
	if (!phone.matches) return;

	let size = 72;

	title.style.fontSize = `${size}px`;
	while (size > 36 && title.scrollWidth > title.clientWidth) title.style.fontSize = `${--size}px`;
}

export function fitTitle() {
	const title = document.querySelector('.hero__title');
	const refit = () => fit(title);

	document.fonts.ready.then(refit);
	addEventListener('resize', refit);
}
