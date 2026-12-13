// A small streaming CSV reader, so a 50 MB sanctions list can be read chunk
// by chunk without holding it in memory. Handles quoted fields, doubled
// quotes, line breaks inside quotes, and CRLF. delimiter is one character.

export function createCsvParser({ delimiter = ',', onRow }) {
  let field = '';
  let row = [];
  let inQuotes = false;
  let pendingQuote = false; // saw a quote inside a quoted field; next char decides if it was an escape
  let started = false;      // anything seen for the current row

  const endField = () => { row.push(field); field = ''; };
  const endRow = () => {
    endField();
    if (!(row.length === 1 && row[0] === '' && !started)) onRow(row);
    row = [];
    started = false;
  };

  return {
    write(text) {
      for (let i = 0; i < text.length; i++) {
        const ch = text[i];
        if (pendingQuote) {
          pendingQuote = false;
          if (ch === '"') { field += '"'; continue; }
          inQuotes = false; // the quote closed the field; fall through and handle ch normally
        }
        if (inQuotes) {
          if (ch === '"') pendingQuote = true;
          else field += ch;
          continue;
        }
        if (ch === '"' && field === '') { inQuotes = true; started = true; }
        else if (ch === delimiter) { started = true; endField(); }
        else if (ch === '\n') endRow();
        else if (ch === '\r') { /* part of CRLF */ }
        else { field += ch; started = true; }
      }
    },
    end() {
      if (pendingQuote) { pendingQuote = false; inQuotes = false; }
      if (started || field !== '' || row.length) endRow();
    },
  };
}

// Reads a fetch Response body through the parser, decoding as it goes.
export async function parseCsvResponse(response, options) {
  const parser = createCsvParser(options);
  const decoder = new TextDecoder('utf-8');
  const reader = response.body.getReader();
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    parser.write(decoder.decode(value, { stream: true }));
  }
  parser.write(decoder.decode());
  parser.end();
}
