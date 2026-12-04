import express from 'express';
import { registerUser } from '../controllers/authController';
import { checkBody, throttleRegister } from '../middleware/auth';

const router = express.Router();

router
    .route('/')
    .post(throttleRegister, checkBody, registerUser);

export default router;