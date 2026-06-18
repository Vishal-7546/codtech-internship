/**
 * ============================================================
 *  TASK 2 — RESTful Library Management API
 *  CODTECH IT Solutions — Software Development Internship
 *  Author : Vishal (ENG22CS0503), Dayananda Sagar University
 *  Stack  : Node.js · Express.js · MongoDB (Mongoose)
 * ============================================================
 *
 *  SETUP (run these once):
 *    npm install express mongoose dotenv
 *    # Optional — set MONGO_URI in .env or it defaults to localhost
 *
 *  START:
 *    node task2_library_api.js
 *
 *  API BASE URL: http://localhost:3000
 *
 * ── ENDPOINTS ──────────────────────────────────────────────
 *
 *  BOOKS
 *  GET    /api/books            → List all books (paginated)
 *  GET    /api/books/:id        → Get a single book
 *  POST   /api/books            → Add a new book
 *  PUT    /api/books/:id        → Update a book
 *  DELETE /api/books/:id        → Soft-delete a book
 *
 *  MEMBERS
 *  GET    /api/members          → List all members
 *  POST   /api/members          → Register a new member
 *  PUT    /api/members/:id      → Update member info
 *  DELETE /api/members/:id      → Remove a member
 *
 *  BORROW / RETURN
 *  POST   /api/borrow           → Borrow a book
 *  POST   /api/return           → Return a book (calculates fine)
 *  GET    /api/borrow/active    → List all active loans
 * ============================================================
 */

'use strict';

require('dotenv').config();

const express  = require('express');
const mongoose = require('mongoose');

const app  = express();
const PORT = process.env.PORT || 3000;
const MONGO_URI = process.env.MONGO_URI || 'mongodb://127.0.0.1:27017/library_db';

/* ── Middleware ────────────────────────────────────────────── */
app.use(express.json());
app.use((req, _res, next) => {
  console.log(`[${new Date().toISOString()}] ${req.method} ${req.originalUrl}`);
  next();
});

/* ── MongoDB Connection ────────────────────────────────────── */
mongoose.connect(MONGO_URI)
  .then(() => console.log('✅  Connected to MongoDB:', MONGO_URI))
  .catch(err => { console.error('❌  MongoDB connection error:', err.message); process.exit(1); });

/* ============================================================
 *  SCHEMAS & MODELS
 * ============================================================ */

/* ── Book Schema ─────────────────────────────────────────── */
const bookSchema = new mongoose.Schema({
  title:       { type: String, required: [true, 'Title is required'], trim: true },
  author:      { type: String, required: [true, 'Author is required'], trim: true },
  isbn:        { type: String, required: [true, 'ISBN is required'], unique: true, trim: true },
  genre:       { type: String, default: 'General', trim: true },
  publishedYear: { type: Number },
  totalCopies:   { type: Number, default: 1, min: 0 },
  availableCopies: { type: Number, default: 1, min: 0 },
  isDeleted:   { type: Boolean, default: false },  // soft-delete flag
}, { timestamps: true });

/* Prevent queries from returning soft-deleted books by default */
bookSchema.pre(/^find/, function (next) {
  this.where({ isDeleted: false });
  next();
});

const Book = mongoose.model('Book', bookSchema);

/* ── Member Schema ───────────────────────────────────────── */
const memberSchema = new mongoose.Schema({
  name:    { type: String, required: [true, 'Name is required'], trim: true },
  email:   { type: String, required: [true, 'Email is required'], unique: true, lowercase: true, trim: true },
  phone:   { type: String, trim: true },
  address: { type: String, trim: true },
  membershipDate: { type: Date, default: Date.now },
}, { timestamps: true });

const Member = mongoose.model('Member', memberSchema);

/* ── BorrowRecord Schema ─────────────────────────────────── */
const FINE_PER_DAY = 5; // ₹ 5 per day overdue (configurable)
const MAX_LOAN_DAYS = 14;

const borrowSchema = new mongoose.Schema({
  book:        { type: mongoose.Schema.Types.ObjectId, ref: 'Book',   required: true },
  member:      { type: mongoose.Schema.Types.ObjectId, ref: 'Member', required: true },
  borrowedAt:  { type: Date, default: Date.now },
  dueAt:       { type: Date },          // set at borrow time
  returnedAt:  { type: Date },          // set on return
  isReturned:  { type: Boolean, default: false },
}, { timestamps: true, toJSON: { virtuals: true } });

/* Virtual: calculate fine on the fly */
borrowSchema.virtual('fine').get(function () {
  const end = this.returnedAt || new Date();
  if (end <= this.dueAt) return 0;
  const daysLate = Math.ceil((end - this.dueAt) / (1000 * 60 * 60 * 24));
  return daysLate * FINE_PER_DAY;
});

const BorrowRecord = mongoose.model('BorrowRecord', borrowSchema);

/* ============================================================
 *  HELPER — standard JSON response wrapper
 * ============================================================ */
const ok  = (res, data, status = 200) => res.status(status).json({ success: true,  data });
const err = (res, message, status = 400) => res.status(status).json({ success: false, error: message });

/* ============================================================
 *  BOOK ROUTES
 * ============================================================ */

/* GET /api/books — list all books with pagination */
app.get('/api/books', async (req, res) => {
  try {
    const page  = Math.max(1, parseInt(req.query.page)  || 1);
    const limit = Math.min(50, parseInt(req.query.limit) || 10);
    const skip  = (page - 1) * limit;
    const search = req.query.search;

    const query = {};
    if (search) {
      const re = new RegExp(search, 'i');
      query.$or = [{ title: re }, { author: re }, { genre: re }];
    }

    const [books, total] = await Promise.all([
      Book.find(query).skip(skip).limit(limit).lean(),
      Book.countDocuments(query),
    ]);

    ok(res, { books, total, page, totalPages: Math.ceil(total / limit) });
  } catch (e) { err(res, e.message, 500); }
});

/* GET /api/books/:id — single book */
app.get('/api/books/:id', async (req, res) => {
  try {
    const book = await Book.findById(req.params.id).lean();
    if (!book) return err(res, 'Book not found', 404);
    ok(res, book);
  } catch (e) { err(res, e.message, 400); }
});

/* POST /api/books — add a new book */
app.post('/api/books', async (req, res) => {
  try {
    const { title, author, isbn, genre, publishedYear, totalCopies } = req.body;
    const copies = parseInt(totalCopies) || 1;
    const book = await Book.create({ title, author, isbn, genre, publishedYear, totalCopies: copies, availableCopies: copies });
    ok(res, book, 201);
  } catch (e) {
    const status = e.code === 11000 ? 409 : 400;
    err(res, e.code === 11000 ? 'ISBN already exists' : e.message, status);
  }
});

/* PUT /api/books/:id — update a book */
app.put('/api/books/:id', async (req, res) => {
  try {
    const allowed = ['title', 'author', 'genre', 'publishedYear', 'totalCopies'];
    const updates = {};
    allowed.forEach(f => { if (req.body[f] !== undefined) updates[f] = req.body[f]; });

    const book = await Book.findByIdAndUpdate(req.params.id, { $set: updates }, { new: true, runValidators: true });
    if (!book) return err(res, 'Book not found', 404);
    ok(res, book);
  } catch (e) { err(res, e.message, 400); }
});

/* DELETE /api/books/:id — soft delete */
app.delete('/api/books/:id', async (req, res) => {
  try {
    const book = await Book.findByIdAndUpdate(req.params.id, { isDeleted: true }, { new: true });
    if (!book) return err(res, 'Book not found', 404);
    ok(res, { message: 'Book deleted (soft)', id: book._id });
  } catch (e) { err(res, e.message, 400); }
});

/* ============================================================
 *  MEMBER ROUTES
 * ============================================================ */

/* GET /api/members */
app.get('/api/members', async (req, res) => {
  try {
    const members = await Member.find().lean();
    ok(res, members);
  } catch (e) { err(res, e.message, 500); }
});

/* POST /api/members */
app.post('/api/members', async (req, res) => {
  try {
    const { name, email, phone, address } = req.body;
    const member = await Member.create({ name, email, phone, address });
    ok(res, member, 201);
  } catch (e) {
    err(res, e.code === 11000 ? 'Email already registered' : e.message, e.code === 11000 ? 409 : 400);
  }
});

/* PUT /api/members/:id */
app.put('/api/members/:id', async (req, res) => {
  try {
    const { name, phone, address } = req.body;
    const member = await Member.findByIdAndUpdate(req.params.id, { $set: { name, phone, address } }, { new: true });
    if (!member) return err(res, 'Member not found', 404);
    ok(res, member);
  } catch (e) { err(res, e.message, 400); }
});

/* DELETE /api/members/:id */
app.delete('/api/members/:id', async (req, res) => {
  try {
    const member = await Member.findByIdAndDelete(req.params.id);
    if (!member) return err(res, 'Member not found', 404);
    ok(res, { message: 'Member removed', id: member._id });
  } catch (e) { err(res, e.message, 400); }
});

/* ============================================================
 *  BORROW / RETURN ROUTES
 * ============================================================ */

/* POST /api/borrow — borrow a book */
app.post('/api/borrow', async (req, res) => {
  try {
    const { bookId, memberId } = req.body;
    if (!bookId || !memberId) return err(res, 'bookId and memberId are required');

    const [book, member] = await Promise.all([
      Book.findById(bookId),
      Member.findById(memberId),
    ]);
    if (!book)   return err(res, 'Book not found', 404);
    if (!member) return err(res, 'Member not found', 404);
    if (book.availableCopies < 1) return err(res, 'No copies available', 409);

    /* Check member doesn't already have this book borrowed */
    const existing = await BorrowRecord.findOne({ book: bookId, member: memberId, isReturned: false });
    if (existing) return err(res, 'Member already has this book borrowed', 409);

    const dueAt = new Date(Date.now() + MAX_LOAN_DAYS * 24 * 60 * 60 * 1000);
    const record = await BorrowRecord.create({ book: bookId, member: memberId, dueAt });

    book.availableCopies -= 1;
    await book.save();

    ok(res, { record, dueAt, maxLoanDays: MAX_LOAN_DAYS }, 201);
  } catch (e) { err(res, e.message, 400); }
});

/* POST /api/return — return a book */
app.post('/api/return', async (req, res) => {
  try {
    const { borrowId } = req.body;
    if (!borrowId) return err(res, 'borrowId is required');

    const record = await BorrowRecord.findById(borrowId).populate('book');
    if (!record)           return err(res, 'Borrow record not found', 404);
    if (record.isReturned) return err(res, 'Book already returned', 409);

    record.returnedAt = new Date();
    record.isReturned = true;
    await record.save();

    record.book.availableCopies += 1;
    await record.book.save();

    ok(res, {
      message   : 'Book returned successfully',
      fine      : record.fine,
      returnedAt: record.returnedAt,
      daysLate  : record.fine > 0 ? Math.ceil((record.returnedAt - record.dueAt) / (1000 * 60 * 60 * 24)) : 0,
    });
  } catch (e) { err(res, e.message, 400); }
});

/* GET /api/borrow/active — active loans */
app.get('/api/borrow/active', async (req, res) => {
  try {
    const records = await BorrowRecord.find({ isReturned: false })
      .populate('book', 'title author isbn')
      .populate('member', 'name email')
      .lean({ virtuals: true });
    ok(res, records);
  } catch (e) { err(res, e.message, 500); }
});

/* ── Health check ─────────────────────────────────────────── */
app.get('/health', (_req, res) => res.json({ status: 'ok', timestamp: new Date().toISOString() }));

/* ── 404 handler ──────────────────────────────────────────── */
app.use((_req, res) => err(res, 'Route not found', 404));

/* ── Global error handler ─────────────────────────────────── */
app.use((error, _req, res, _next) => {
  console.error('Unhandled error:', error);
  err(res, error.message || 'Internal server error', 500);
});

/* ── Start server ─────────────────────────────────────────── */
app.listen(PORT, () => {
  console.log(`\n🚀  Library API running on http://localhost:${PORT}`);
  console.log('📚  Endpoints:');
  console.log('    GET  /api/books          – list books (paginated, ?search=)');
  console.log('    POST /api/books          – add book');
  console.log('    GET  /api/books/:id      – single book');
  console.log('    PUT  /api/books/:id      – update book');
  console.log('    DELETE /api/books/:id    – soft-delete book');
  console.log('    GET  /api/members        – list members');
  console.log('    POST /api/members        – add member');
  console.log('    PUT  /api/members/:id    – update member');
  console.log('    DELETE /api/members/:id  – remove member');
  console.log('    POST /api/borrow         – borrow book');
  console.log('    POST /api/return         – return book (auto-fine)');
  console.log('    GET  /api/borrow/active  – active loans\n');
});

module.exports = app;  // for testing
