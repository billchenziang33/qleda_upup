export async function loadPdfPreviewUrl(url: string, signal: AbortSignal) {
  const response = await fetch(url, { signal });
  if (!response.ok) throw new Error(`PDF preview request failed: ${response.status}`);
  const content = await response.blob();
  if (signal.aborted) throw new DOMException("PDF preview cancelled", "AbortError");
  return URL.createObjectURL(new Blob([content], { type: "application/pdf" }));
}
