const express = require('express');
const http = require('http');
const cors = require('cors');
const morgan = require('morgan');
const dotenv = require('dotenv');
const mongoose = require('mongoose');
let compression = null;
try {
  compression = require('compression');
} catch (_) {}

// Shared infrastructure
const connectDB = require('./src/shared/config/database');
const { errorHandler, notFound } = require('./src/shared/middleware/errorHandler');
const { authenticateUser } = require('./src/shared/middleware/authMiddleware');
const { apiBurstLimiter, actionSpikeGuard } = require('./src/shared/middleware/burstProtection');
const { initSocket } = require('./src/shared/socket/socketManager');

// Load environment variables
const path = require('path');
dotenv.config({ path: path.join(__dirname, '.env') });
dotenv.config();

// Connect to MongoDB
connectDB();

// Midnight & daily shift auto-close worker (cleans past unclosed shifts from MongoDB Atlas)
const { autoClosePastDayShifts } = require('./src/modules/hr/controllers/attendanceController');
mongoose.connection.once('open', () => {
  autoClosePastDayShifts();
  setInterval(autoClosePastDayShifts, 30 * 60 * 1000);
});

const app = express();

// Gzip/Deflate response compression (shrinks JSON payloads by 70-80% for low bandwidth)
if (compression) {
  app.use(compression({
    threshold: 1024,
    filter: (req, res) => {
      if (req.headers['x-no-compression']) return false;
      return compression.filter(req, res);
    }
  }));
}

const allowedOrigins = [
  'http://localhost:5173',
  'http://localhost:5174',
  'http://127.0.0.1:5173',
  'http://127.0.0.1:5174',
  'https://enterprise-management-system-two.vercel.app',
  process.env.FRONTEND_URL
].filter(Boolean);

const corsOptions = {
  origin: (origin, callback) => {
    if (!origin) return callback(null, true);
    if (
      allowedOrigins.includes(origin) ||
      origin.endsWith('.vercel.app') ||
      origin.startsWith('http://localhost:') ||
      origin.startsWith('http://127.0.0.1:') ||
      process.env.NODE_ENV !== 'production'
    ) {
      return callback(null, true);
    }
    return callback(new Error(`CORS blocked for origin: ${origin}`));
  },
  credentials: true,
  methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
  allowedHeaders: ['Content-Type', 'Authorization', 'x-user-id', 'x-user-email', 'x-user-code', 'x-user-role', 'x-user-permissions', 'x-seed-secret', 'Accept']
};

app.use(cors(corsOptions));
app.options('*', cors(corsOptions));
app.use(express.json({ limit: '10mb' }));
app.use(express.urlencoded({ limit: '10mb', extended: true }));

if (process.env.NODE_ENV === 'development') {
  app.use(morgan('dev'));
} else {
  // In production, log only errors/warnings (status >= 400) to eliminate overhead of 200/304 logging
  app.use(morgan('combined', { skip: (req, res) => res.statusCode < 400 }));
}

// Health check routes (With graceful 2s connection buffer to avoid 503 on cold start)
const handleHealthCheck = async (req, res) => {
  if (mongoose.connection.readyState !== 1) {
    const start = Date.now();
    while (mongoose.connection.readyState !== 1 && Date.now() - start < 2000) {
      await new Promise(r => setTimeout(r, 100));
    }
  }
  const isDbReady = mongoose.connection.readyState === 1;
  res.status(isDbReady ? 200 : 503).json({
    status: isDbReady ? 'online' : 'connecting',
    database: isDbReady ? 'connected' : 'connecting',
    system: 'Enterprise Management System (EMS) API',
    version: '1.0.0',
    timestamp: new Date().toISOString()
  });
};

app.get('/api/health', handleHealthCheck);
app.get('/health', handleHealthCheck);
app.get('/api/ping', (req, res) => res.status(200).send('pong'));
app.get('/ping', (req, res) => res.status(200).send('pong'));

// Database Seed / Reset Endpoint (STRICTLY LOCKED in production to protect live MongoDB data)
app.post('/api/seed', async (req, res) => {
  const allowSeed = process.env.ALLOW_DB_SEED === 'true';
  const configuredSecret = process.env.SEED_SECRET;
  const providedSecret = req.headers['x-seed-secret'] || req.body?.seedSecret;

  if (!allowSeed || !configuredSecret || providedSecret !== configuredSecret) {
    return res.status(403).json({
      success: false,
      message: 'Database seed/reset endpoint is disabled to protect live production data.'
    });
  }

  try {
    const { seedDatabase } = require('./src/seeders/seed');
    await seedDatabase();
    res.json({ success: true, message: 'Database successfully seeded with actual enterprise data!' });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

// ─── Public Authentication & Public Branding Routes ─────────────────────────
app.use('/api/auth', require('./src/modules/auth/routes/authRoutes'));
app.get('/api/company-settings', require('./src/modules/settings/controllers/companySettingsController').getCompanySettings);

// Authenticate user, tenant scoping, and burst/spike protection middleware
app.use('/api', apiBurstLimiter);
app.use('/api', authenticateUser);
app.use('/api', actionSpikeGuard);

// ─── Mount Module Routes ────────────────────────────────────────────────────
// HR Module
app.use('/api/employees',    require('./src/modules/hr/routes/employeeRoutes'));
app.use('/api/leaves',       require('./src/modules/hr/routes/leaveRoutes'));
app.use('/api/attendance',   require('./src/modules/hr/routes/attendanceRoutes'));
app.use('/api/holidays',     require('./src/modules/hr/routes/holidayRoutes'));
app.use('/api/appreciations', require('./src/modules/hr/routes/appreciationRoutes'));
app.use('/api/documents',    require('./src/modules/hr/routes/documentRoutes'));

// Work Module (Projects, Tasks, Timesheets)
app.use('/api/projects',     require('./src/modules/work/routes/projectRoutes'));
app.use('/api/tasks',        require('./src/modules/work/routes/taskRoutes'));
app.use('/api/timesheet',    require('./src/modules/work/routes/timesheetRoutes'));
app.use('/api/timesheets',   require('./src/modules/work/routes/timesheetRoutes'));
app.use('/api/timer',        require('./src/modules/work/routes/timesheetRoutes'));
app.use('/api/timelogs',     require('./src/modules/work/routes/timesheetRoutes'));
app.use('/api/timelog',      require('./src/modules/work/routes/timesheetRoutes'));

// CRM Module (Leads, Notices, Tickets, Events, Conversations, Calls)
app.use('/api/leads',         require('./src/modules/crm/routes/leadRoutes'));
app.use('/api/conversations', require('./src/modules/crm/routes/conversationRoutes'));
app.use('/api/calls',         require('./src/modules/crm/routes/callHistoryRoutes'));
app.use('/api/notices',       require('./src/modules/notices/routes/noticeRoutes'));
app.use('/api/tickets',       require('./src/modules/tickets/routes/ticketRoutes'));
app.use('/api/events',        require('./src/modules/events/routes/eventRoutes'));

// Finance Module (Expenses)
app.use('/api/expenses',     require('./src/modules/finance/routes/expenseRoutes'));

// Company Settings & Resignations Module
app.use('/api/company-settings', require('./src/modules/settings/routes/companySettingsRoutes'));
app.use('/api/resignations',     require('./src/modules/hr/routes/resignationRoutes'));

// 404 & Error Handlers
app.use(notFound);
app.use(errorHandler);

const PORT = process.env.PORT || 5000;
const server = http.createServer(app);
server.keepAliveTimeout = 65000;
server.headersTimeout = 66000;
server.requestTimeout = 30000;
initSocket(server);

process.on('unhandledRejection', (reason) => {
  console.error('⚠️ Unhandled Promise Rejection (prevented crash):', reason?.message || reason);
});

process.on('uncaughtException', (err) => {
  console.error('⚠️ Uncaught Exception (prevented crash):', err?.message || err);
});

server.listen(PORT, () => {
  console.log(`🚀 Enterprise Management System (EMS) Backend Server running on port ${PORT}`);
  console.log(`📡 API Endpoints ready at http://localhost:${PORT}/api/`);
  console.log(`⚡ Socket.IO Real-Time Engine Active`);
});
