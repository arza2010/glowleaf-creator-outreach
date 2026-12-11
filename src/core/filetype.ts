// An .xlsx file is a ZIP container, and every ZIP starts with the bytes "PK" 03 04 (or 05 06 when empty, 07 08 spanned).
// We trust the bytes over the file name: a real workbook called roster.csv should still open,
// and a CSV called roster.xlsx is rejected later when the workbook cannot be read.
export function isZipContainer(bytes: Uint8Array): boolean {
  return bytes.length >= 4 && bytes[0] === 0x50 && bytes[1] === 0x4b && [0x03, 0x05, 0x07].includes(bytes[2]) && [0x04, 0x06, 0x08].includes(bytes[3]);
}
