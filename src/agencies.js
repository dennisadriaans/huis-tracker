// Configuratie per makelaar. Een site toevoegen = hier een blok toevoegen.
//   start    overzichtspagina('s)
//   link     regex op absolute URL's van woningpagina's
//   next     regex op absolute URL's van vervolgpagina's
//   context  welke kaarttekst bij de link hoort: 'after' (standaard) of 'before'
//   cityFromPage  de titel bevat geen plaats; gebruik postcode + plaats uit de pagina
//   photo    past een foto-URL aan, bijvoorbeeld naar een ander formaat
//   image    regex op foto-URL's; groep 1 = unieke sleutel van de foto
//   group    sites met dezelfde group worden nooit gelijktijdig bezocht
//   delay    minimaal aantal seconden tussen twee verzoeken

// WordPress: van foto-300x200.jpg naar foto.jpg
const originalSize = (src) => src.replace(/-\d+x\d+(?=\.\w+$)/, '');

const realworks = (id, name, host) => ({
  id, name, site: `https://${host}/`, group: 'realworks', delay: 50,
  start: [`https://${host}/aanbod/woningaanbod/koop/`],
  link: /\/aanbod\/woningaanbod\/[^/]+\/koop\/huis-\d+-[^/?#]+\/$/i,
  next: /\/aanbod\/woningaanbod\/koop\/pagina-\d+\/$/i,
  image: /https:\/\/images\.realworks\.nl\/servlets\/images\/media\.objectmedia\/(\d+)\.\w+\?[^"' ]*?\bheight=900&[^"'\s#]*/g,
});

export const AGENCIES = [
  realworks('bato', 'Bato Makelaars', 'www.batomakelaars.nl'),
  realworks('cheizoo', 'Cheizoo Makelaardij', 'www.cheizoomakelaardij.nl'),
  realworks('leygraaf', 'Makelaardij de Leygraaf', 'www.makelaardijdeleygraaf.nl'),
  realworks('ploegmakers', 'Evelien Ploegmakers Makelaardij', 'www.evelienploegmakers.nl'),
  realworks('woonregisseurs', 'Woonregisseurs', 'www.woonregisseurs.nl'),
  {
    id: 'krabben', name: 'Van der Krabben Makelaardij', site: 'https://www.krabben.nl/',
    start: ['https://www.krabben.nl/wonen/aanbod'],
    link: /\/wonen\/aanbod\/[^/?#]+$/, next: /\/wonen\/aanbod\?page=\d+$/,
    photo: (src) => src.replace('/resize/2000x/', '/resize/1200x/'),
    image: /https:\/\/www\.krabben\.nl\/cdn\/([0-9a-f-]{36})\/-\/resize\/2000x\/[^"' ,)]+/g,
  },
  {
    id: 'heuvel', name: 'Heuvel Makelaars', site: 'https://www.vandenheuvel.nl/',
    start: ['https://www.vandenheuvel.nl/woningaanbod/koop'],
    link: /\/woningaanbod\/koop\/[^/?#]+\/[^/?#]+$/, next: /\/woningaanbod\/koop\?page=\d+$/,
    image: /https:\/\/[a-z0-9]+\.cloudfront\.net\/wonen\/\d+\/(\d+)\.\w+/g,
  },
  {
    id: 'nikki', name: 'Via Nikki Makelaardij', site: 'https://vianikki.nl/',
    start: ['https://vianikki.nl/Aanbod/Te-koop/', 'https://vianikki.nl/Aanbod/Binnenkort-te-koop/'],
    link: /\/Aanbod\/(?:Te-koop|Binnenkort-te-koop)\/[^/?#]+\/$/, noCards: true,
    image: /\/\.cm4all\/uproc\.php\/0\/[^"' ,)]+?\/\.([^"' ,)/]+\.(?:jpe?g|png|webp))\/picture-1600[^"' ,)]*/gi,
    status: (url) => (url.includes('/Binnenkort-') ? 'binnenkort' : 'beschikbaar'),
  },
  {
    id: 'ilzze', name: 'Ilzze Makelaardij', site: 'https://ilzze.nl/',
    start: ['https://ilzze.nl/aanbod/'], photo: originalSize,
    link: /\/woning\/[^/?#]+\/$/, next: /\/aanbod\/page\/\d+\/$/,
    image: /https:\/\/ilzze\.nl\/wp-content\/uploads\/\d+\/\d+\/([A-Za-z]{3}[\w-]*?-\d+)(?:-scaled|-830x460)?\.jpe?g/g,
  },
  {
    id: 'akker', name: 'Akker Makelaardij', site: 'https://www.akkermakelaardij.nl/',
    start: ['https://www.akkermakelaardij.nl/aanbod/'],
    link: /\/aanbod\/[a-z0-9][^/?#]+\/$/, next: /\/aanbod\/\?_paged=\d+$/,
    pages: (html) => {
      const n = Number(html.match(/"total_pages":(\d+)/)?.[1] ?? 1);
      return Array.from({ length: n - 1 }, (_, i) => `https://www.akkermakelaardij.nl/aanbod/?_paged=${i + 2}`);
    },
    image: /https:\/\/www\.akkermakelaardij\.nl\/wp-content\/uploads\/\d+\/\d+\/(\d{6,})-1024x\d+\.\w+/g,
  },
  {
    id: 'digimakelaars', name: 'Digimakelaars', site: 'https://digimakelaars.nl/',
    start: ['https://digimakelaars.nl/woningen/'], context: 'before', cityFromPage: true,
    link: /\/woning\/[^/?#]+\/$/, next: /\/woningen\/page\/\d+\/$/,
    image: /https:\/\/images\.realworks\.nl\/servlets\/images\/media\.objectmedia\/(\d+)\.\w+\?[^"' ,)]+/g,
  },
  {
    id: 'kordaat', name: 'Kordaat Makelaars', site: 'https://www.kordaatmakelaars.nl/',
    start: ['https://www.kordaatmakelaars.nl/woningaanbod/'],
    link: /\/woningaanbod\/(?!feed\/|page\/)[^/?#]+\/$/, next: /\/woningaanbod\/page\/\d+\/$/,
    cityFromPage: true, photo: originalSize,
    image: /https:\/\/www\.kordaatmakelaars\.nl\/wp-content\/uploads\/\d+\/\d+\/(\d{4,}-[^"' ,)/]+?)(?:-\d+x\d+)?\.(?:jpe?g|png|webp)/g,
  },
];

// Deze sites weren geautomatiseerd bezoek met een botcontrole. Die omzeilen we niet;
// de app toont ze als link zodat je ze zelf kunt bekijken.
export const BLOCKED = [
  { id: 'bergenbroek', name: 'Berg & Broek Makelaardij', site: 'https://www.bergenbroek.nl/woningaanbod/koop/oss' },
  { id: 'walboomers', name: 'Walboomers-Timmers', site: 'https://www.walboomers-timmers.nl/' },
  { id: 'raadhuys', name: 'Raadhuys Makelaars', site: 'https://www.raadhuysmakelaars.nl/aanbod/woningaanbod/OSS/koop/' },
];

// Grove voorselectie zodat we geen detailpagina's ophalen van woningen ver buiten de regio.
// De echte grens (Oss + 2 km) volgt uit de coördinaten.
export const REGION = /\b(oss|berghem|heesch|geffen|macharen|haren|megen|oijen|lithoijen|teeffelen|lith|nuland|vinkel|herpen|deursen|dennenburg|huisseling|ravenstein|schaijk|nistelrode|loosbroek)\b/i;
