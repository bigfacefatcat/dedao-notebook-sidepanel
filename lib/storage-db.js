/**
 * DeepScribe IndexedDB Persistence Layer
 *
 * Stores captured Dedao books and pages locally in the browser so long books
 * support resume-from-breakpoint (断点续采), page preview/deletion, and
 * re-exporting without re-capturing. Zero cloud sync.
 */

(function (root) {
  "use strict";

  const DB_NAME = "DeepScribeDB";
  const DB_VERSION = 1;
  const STORE_BOOKS = "books";
  const STORE_PAGES = "pages";

  let dbPromise = null;

  function openDB() {
    if (dbPromise) return dbPromise;
    dbPromise = new Promise((resolve, reject) => {
      const req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = (ev) => {
        const db = ev.target.result;
        if (!db.objectStoreNames.contains(STORE_BOOKS)) {
          const bookStore = db.createObjectStore(STORE_BOOKS, { keyPath: "bookId" });
          bookStore.createIndex("updatedAt", "updatedAt", { unique: false });
        }
        if (!db.objectStoreNames.contains(STORE_PAGES)) {
          const pageStore = db.createObjectStore(STORE_PAGES, { keyPath: "id" });
          pageStore.createIndex("bookId", "bookId", { unique: false });
          pageStore.createIndex("bookOrder", ["bookId", "pageNumber"], { unique: false });
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
    return dbPromise;
  }

  function txDone(tx) {
    return new Promise((resolve, reject) => {
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error || new Error("Transaction aborted"));
    });
  }

  async function upsertBook(book) {
    const db = await openDB();
    const tx = db.transaction(STORE_BOOKS, "readwrite");
    const store = tx.objectStore(STORE_BOOKS);
    const existing = await new Promise((res, rej) => {
      const r = store.get(book.bookId);
      r.onsuccess = () => res(r.result || null);
      r.onerror = () => rej(r.error);
    });
    const merged = {
      bookId: book.bookId,
      title: book.title || (existing && existing.title) || "未命名得到书籍",
      author: book.author || (existing && existing.author) || "",
      url: book.url || (existing && existing.url) || "",
      pageCount: typeof book.pageCount === "number" ? book.pageCount : (existing ? existing.pageCount : 0),
      totalBytes: typeof book.totalBytes === "number" ? book.totalBytes : (existing ? existing.totalBytes : 0),
      createdAt: (existing && existing.createdAt) || Date.now(),
      updatedAt: Date.now(),
    };
    store.put(merged);
    await txDone(tx);
    return merged;
  }

  async function listBooks() {
    const db = await openDB();
    const tx = db.transaction(STORE_BOOKS, "readonly");
    const store = tx.objectStore(STORE_BOOKS);
    return new Promise((resolve, reject) => {
      const req = store.getAll();
      req.onsuccess = () => {
        const list = (req.result || []).sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
        resolve(list);
      };
      req.onerror = () => reject(req.error);
    });
  }

  async function getBook(bookId) {
    const db = await openDB();
    const tx = db.transaction(STORE_BOOKS, "readonly");
    return new Promise((resolve, reject) => {
      const req = tx.objectStore(STORE_BOOKS).get(bookId);
      req.onsuccess = () => resolve(req.result || null);
      req.onerror = () => reject(req.error);
    });
  }

  async function addPage(page) {
    const db = await openDB();
    const pages = await getBookPages(page.bookId);
    const nextNumber = pages.length > 0 ? pages[pages.length - 1].pageNumber + 1 : 1;
    const record = {
      id: `${page.bookId}::${Date.now()}::${nextNumber}`,
      bookId: page.bookId,
      pageNumber: page.pageNumber || nextNumber,
      chapter: page.chapter || "",
      progressText: page.progressText || "",
      hash: page.hash || "",
      dataUrl: page.dataUrl,
      byteLength: page.byteLength || 0,
      width: page.width || 0,
      height: page.height || 0,
      text: page.text || "",
      ocrSource: page.ocrSource || "",
      capturedAt: Date.now(),
    };

    const tx = db.transaction([STORE_PAGES, STORE_BOOKS], "readwrite");
    tx.objectStore(STORE_PAGES).put(record);

    const bookStore = tx.objectStore(STORE_BOOKS);
    const book = await new Promise((res, rej) => {
      const r = bookStore.get(page.bookId);
      r.onsuccess = () => res(r.result || null);
      r.onerror = () => rej(r.error);
    });
    const totalBytes = pages.reduce((acc, p) => acc + (p.byteLength || 0), 0) + record.byteLength;
    bookStore.put({
      bookId: page.bookId,
      title: (book && book.title) || page.bookTitle || "未命名得到书籍",
      author: (book && book.author) || "",
      url: (book && book.url) || page.url || "",
      pageCount: pages.length + 1,
      totalBytes,
      createdAt: (book && book.createdAt) || Date.now(),
      updatedAt: Date.now(),
    });

    await txDone(tx);
    return record;
  }

  async function updatePageText(pageId, text, ocrSource) {
    const db = await openDB();
    const tx = db.transaction(STORE_PAGES, "readwrite");
    const store = tx.objectStore(STORE_PAGES);
    const rec = await new Promise((res, rej) => {
      const r = store.get(pageId);
      r.onsuccess = () => res(r.result || null);
      r.onerror = () => rej(r.error);
    });
    if (!rec) return null;
    rec.text = text;
    rec.ocrSource = ocrSource || rec.ocrSource;
    store.put(rec);
    await txDone(tx);
    return rec;
  }

  async function getBookPages(bookId) {
    const db = await openDB();
    const tx = db.transaction(STORE_PAGES, "readonly");
    const idx = tx.objectStore(STORE_PAGES).index("bookId");
    return new Promise((resolve, reject) => {
      const req = idx.getAll(IDBKeyRange.only(bookId));
      req.onsuccess = () => {
        const list = (req.result || []).sort((a, b) => a.pageNumber - b.pageNumber);
        resolve(list);
      };
      req.onerror = () => reject(req.error);
    });
  }

  async function deletePage(bookId, pageId) {
    const db = await openDB();
    const pages = await getBookPages(bookId);
    const remaining = pages.filter((p) => p.id !== pageId);

    const tx = db.transaction([STORE_PAGES, STORE_BOOKS], "readwrite");
    const pageStore = tx.objectStore(STORE_PAGES);
    pageStore.delete(pageId);

    // Renumber remaining pages cleanly
    remaining.forEach((p, idx) => {
      if (p.pageNumber !== idx + 1) {
        p.pageNumber = idx + 1;
        pageStore.put(p);
      }
    });

    const bookStore = tx.objectStore(STORE_BOOKS);
    const book = await new Promise((res, rej) => {
      const r = bookStore.get(bookId);
      r.onsuccess = () => res(r.result || null);
      r.onerror = () => rej(r.error);
    });
    if (book) {
      book.pageCount = remaining.length;
      book.totalBytes = remaining.reduce((acc, p) => acc + (p.byteLength || 0), 0);
      book.updatedAt = Date.now();
      bookStore.put(book);
    }

    await txDone(tx);
    return remaining;
  }

  async function deleteBook(bookId) {
    const db = await openDB();
    const pages = await getBookPages(bookId);
    const tx = db.transaction([STORE_PAGES, STORE_BOOKS], "readwrite");
    const pageStore = tx.objectStore(STORE_PAGES);
    for (const p of pages) {
      pageStore.delete(p.id);
    }
    tx.objectStore(STORE_BOOKS).delete(bookId);
    await txDone(tx);
  }

  root.DeepScribeDB = {
    upsertBook,
    listBooks,
    getBook,
    addPage,
    updatePageText,
    getBookPages,
    deletePage,
    deleteBook,
  };
})(typeof self !== "undefined" ? self : this);
