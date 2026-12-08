# Plan B assets used by Bitcoin Watch

This site adopts the applicable semantic values from the clean local LuganoPlanB/branding snapshot `ba333c6e21483e2606983bb733942812e0b35aad`. The original token source is `tokens/tokens.css`, SHA-256 `6bd02ea7e020a62a3e699e12a991a5329388bad62750ee28ccd2e36e90dfd71f`. Source: https://github.com/LuganoPlanB/branding/tree/ba333c6e21483e2606983bb733942812e0b35aad

`assets/research.css` preserves the light/dark canvas, text, secondary text, accent, strong accent, highlight, focus and strong-border values. It maps the source's explicit dark selector to the reader's `prefers-color-scheme: dark`. Links use the strong accent for text contrast. The page composition follows this repository's approved DESIGN.md. No dependency on a sibling checkout remains at build or runtime.

Inter Latin variable WOFF2 was copied byte-for-byte from that snapshot's `assets/fonts/inter-latin.woff2` into the same durable path here. SHA-256: `3100e775e8616cd2611beecfa23a4263d7037586789b43f035236a2e6fbd4c62`. The font is self-hosted, upright weights 100–900. Branding records Fontsource 5.2.8 as its source: https://cdn.jsdelivr.net/npm/@fontsource-variable/inter@5.2.8/files/inter-latin-wght-normal.woff2

The upstream SIL Open Font License was also copied unchanged into `assets/fonts/OFL.txt`; SHA-256 `262481e844521b326f5ecd053e59b98c8b2da78c8ee1bdbb6e8174305e54935a`. Upstream font and license: https://rsms.me/inter/ and https://github.com/rsms/inter/blob/master/LICENSE.txt

The stylesheet, font and license are explicit publish allowlist entries. The offline build copies their bytes into `_site/`; no font service or package installation is required.
