const express = require('express');
const router = express.Router();
const {
  getDocuments,
  downloadDocument,
  uploadDocument,
  deleteDocument,
  reviewDocument,
  submitOnboardingDocuments,
  decideEmployeeOnboarding
} = require('../controllers/documentController');

router.get('/', getDocuments);
router.get('/:id/download', downloadDocument);
router.post('/', uploadDocument);
router.post('/onboarding-submit', submitOnboardingDocuments);
router.post('/onboarding-decision', decideEmployeeOnboarding);
router.patch('/:id/review', reviewDocument);
router.delete('/:id', deleteDocument);

module.exports = router;
