import { RunwayScroll } from '@webflow/runway-scroll';
import { fitTitle } from './title.js';

document.querySelector('.footer__year').textContent = String(new Date().getFullYear());
fitTitle();

const copy = document.getElementById('intro').cloneNode(true);
for (const el of [copy, ...copy.querySelectorAll('[id]')]) el.removeAttribute('id');
document.querySelector('.seam').append(copy);

new RunwayScroll({ content: document.body });
