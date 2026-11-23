// Original SVG silhouettes. Dimensions and image-space anchor are shared by variants.
const part = (label, width, height, x, y, shapes) => ({
  label, width, height, anchor: [x, y], source: 'procedural-svg',
  svg: '<svg xmlns="http://www.w3.org/2000/svg" width="' + width + '" height="' + height + '"><g stroke="#101820" stroke-width="2" stroke-linejoin="round">' + shapes + '</g></svg>',
})
export const parts = {
  head: part('头部', 88, 84, 38, 82, '<path fill="#dfad8c" d="M13 29Q15 7 42 3Q78 1 79 34L84 49L75 55Q75 76 49 81Q25 80 16 62Z"/><path fill="#334858" d="M12 56Q4 43 6 27Q8 4 40 2Q76 0 83 27L57 25L46 37L31 30L23 57Z"/><path fill="#39c6d6" d="M62 38h12v6H62z"/><path fill="#ac735d" d="M25 45q13-6 12 8q-4 11-12 3z"/>'),
  body: part('躯干', 50, 76, 25, 4, '<path fill="#4c6572" d="M10 3h29l8 26-4 42H7L3 26Z"/>'),
  vest: part('巡行背心', 56, 72, 28, 2, '<path fill="#287b83" d="m8 8 11-5 9 9 8-9 13 6 4 56H4Z"/><path fill="#9de0dc" d="M25 12h6v46h-6z"/><path fill="#253544" d="M5 52h47v11H5z"/>'),
  armor: part('锻炉护甲', 56, 72, 28, 2, '<path fill="#ad6135" d="m4 10 14-7 10 5 10-5 15 7-5 55H8Z"/><path fill="#f3ab68" d="m10 16 18-4 19 4-6 22-13 7-15-7z"/><path fill="#4e3030" d="M9 51h39v10H9z"/>'),
  arm: part('上臂', 22, 44, 11, 8, '<rect x="2" y="2" width="18" height="40" rx="8" fill="#617e8c"/>'),
  forearm: part('前臂', 22, 38, 11, 5, '<rect x="2" y="2" width="18" height="34" rx="8" fill="#b48c73"/>'),
  thigh: part('大腿', 30, 56, 14, 7, '<rect x="2" y="2" width="25" height="52" rx="10" fill="#546577"/>'),
  boot: part('小腿与靴', 37, 58, 12, 6, '<path fill="#344858" d="M3 3h21v37l10 6v9H3Z"/><path stroke="#7794a3" d="M5 27h17M5 34h17"/>'),
  blade: part('短刃', 96, 24, 16, 12, '<path fill="#eccb77" d="M3 8h33v8H3z"/><path fill="#9fd4de" d="M29 4h47l17 8-17 8H29Z"/><path stroke="#527d90" d="M35 12h50"/>'),
  staff: part('信标杖', 96, 24, 16, 12, '<path fill="#b58b63" d="M3 9h74v6H3z"/><path fill="#9476f6" d="m77 2 16 10-16 10-9-10Z"/>'),
  hand: part('握持手', 18, 19, 9, 9, '<rect x="2" y="2" width="14" height="15" rx="6" fill="#dfad8c"/>'),
}
