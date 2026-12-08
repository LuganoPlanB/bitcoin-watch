// Progressive enhancement: every proposal and its link is present in static HTML.
const form = document.querySelector('.bip-search');
const input = document.querySelector('#bip-query');
const rows = [...document.querySelectorAll('.bip-row')];
const results = document.querySelector('#bip-results');
const empty = document.querySelector('.bip-empty');
if (form && input && results && empty) {
  const filter = () => {
    const query = input.value.trim().normalize('NFKC').toLowerCase();
    const numeric = /^(?:bip[ -]*)?0*(\d+)$/.exec(query);
    let count = 0;
    for (const row of rows) {
      row.hidden = !(numeric ? row.dataset.number === String(Number(numeric[1])) : row.dataset.search.includes(query));
      if (!row.hidden) count++;
    }
    results.textContent = `${count} of ${rows.length} proposals${query ? ' match your search' : ''}`;
    empty.hidden = count !== 0;
  };
  form.addEventListener('submit', (event) => { event.preventDefault(); filter(); });
  form.addEventListener('reset', (event) => { event.preventDefault(); input.value = ''; filter(); input.focus(); });
  input.addEventListener('input', filter);
  form.hidden = false;
  filter();
}
