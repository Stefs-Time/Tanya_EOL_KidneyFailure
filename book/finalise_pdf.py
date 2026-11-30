"""Post-processes the Chromium PDF: clean bookmarks and document metadata.

Chromium derives bookmark titles from rendered text, which drops spaces at
line breaks and applies text-transform. This rewrites them from known titles.

Usage: python3 -I finalise_pdf.py <in.pdf> <out.pdf> <spec.json>
spec.json: {"title": str, "author": str, "subject": str, "bookmarks": [{"title": str, "page": int (1-based)}]}
"""
import json
import sys

from pypdf import PdfReader, PdfWriter


def main(src: str, dst: str, spec_path: str) -> None:
    with open(spec_path, encoding="utf-8") as f:
        spec = json.load(f)

    reader = PdfReader(src)
    writer = PdfWriter(clone_from=reader)

    # Drop Chromium's outline and build our own.
    if "/Outlines" in writer._root_object:
        del writer._root_object["/Outlines"]
    for bm in spec["bookmarks"]:
        page = int(bm["page"])
        if not 1 <= page <= len(writer.pages):
            raise ValueError(f"Bookmark page out of range: {bm}")
        writer.add_outline_item(bm["title"], page - 1)
    writer.page_mode = "/UseOutlines"

    writer.add_metadata({
        "/Title": spec["title"],
        "/Author": spec["author"],
        "/Subject": spec["subject"],
        "/Creator": "Grace in the Waiting book build",
    })
    with open(dst, "wb") as f:
        writer.write(f)


if __name__ == "__main__":
    if len(sys.argv) != 4:
        sys.exit(__doc__)
    main(*sys.argv[1:])
