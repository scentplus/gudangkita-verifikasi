export interface ParsedProductRow {
  sku: string;
  name: string;
  variant: string;
  barcode: string;
  stock: number;
}

export function buildProductCsvTemplate(): string {
  return [
    'sku,name,variant,barcode,stock',
    'SP-925-100,925 Signature Extrait de Parfum,100ml,8991234567890,50',
    'SP-925-50,925 Signature Extrait de Parfum,50ml,8991234567891,80',
    'SP-PRO-100,Pro Player Dominant Extrait de Parfum,100ml,8991234567892,60',
  ].join('\n');
}

function splitCsvLine(line: string, delimiter: ',' | ';'): string[] {
  const result: string[] = [];
  let current = '';
  let inQuotes = false;
  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i];
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        current += '"';
        i += 1;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (ch === delimiter && !inQuotes) {
      result.push(current.trim());
      current = '';
    } else {
      current += ch;
    }
  }
  result.push(current.trim());
  return result;
}

export function parseProductCsv(text: string): { rows: ParsedProductRow[]; errors: string[] } {
  const cleaned = text.replace(/^\uFEFF/, '').replace(/\r\n/g, '\n').replace(/\r/g, '\n');
  const lines = cleaned.split('\n').map((l) => l.trim()).filter((l) => l.length > 0);
  if (lines.length < 2) {
    return { rows: [], errors: ['File CSV minimal berisi 1 baris header dan 1 baris data.'] };
  }

  const headerLine = lines[0];
  const delimiter: ',' | ';' = headerLine.split(';').length > headerLine.split(',').length ? ';' : ',';
  const headers = splitCsvLine(headerLine, delimiter).map((h) => h.toLowerCase().replace(/[^a-z0-9_]/g, ''));

  const skuIdx = headers.findIndex((h) => h === 'sku' || h === 'kodesku' || h === 'seller_sku');
  const nameIdx = headers.findIndex((h) => h === 'name' || h === 'nama' || h === 'namaproduk' || h === 'product_name');
  const variantIdx = headers.findIndex((h) => h === 'variant' || h === 'varian' || h === 'variation');
  const barcodeIdx = headers.findIndex((h) => h === 'barcode' || h === 'gtin' || h === 'kodebarcode');
  const stockIdx = headers.findIndex((h) => h === 'stock' || h === 'stok' || h === 'qty');

  if (skuIdx === -1 || nameIdx === -1 || barcodeIdx === -1) {
    return {
      rows: [],
      errors: ['Header wajib minimal: sku, name, barcode (opsional: variant, stock).'],
    };
  }

  const rows: ParsedProductRow[] = [];
  const errors: string[] = [];
  const seenSku = new Set<string>();

  for (let i = 1; i < lines.length; i += 1) {
    const cols = splitCsvLine(lines[i], delimiter);
    const sku = (cols[skuIdx] || '').trim().toUpperCase();
    const name = (cols[nameIdx] || '').trim();
    const barcode = (cols[barcodeIdx] || '').trim().toUpperCase();
    const variant = variantIdx >= 0 ? (cols[variantIdx] || '').trim() : 'Produk Jadi';
    const rawStock = stockIdx >= 0 ? cols[stockIdx] || '0' : '0';
    const stock = Math.max(0, Math.floor(Number(rawStock.replace(/[^0-9-]/g, '')) || 0));

    if (!sku || !name || !barcode) {
      errors.push(`Baris ${i + 1} dilewati: sku, name, atau barcode kosong.`);
      continue;
    }
    if (seenSku.has(sku)) {
      errors.push(`Baris ${i + 1} dilewati: SKU "${sku}" duplikat di file.`);
      continue;
    }
    seenSku.add(sku);
    rows.push({ sku, name, variant: variant || 'Produk Jadi', barcode, stock });
  }

  return { rows, errors };
}
