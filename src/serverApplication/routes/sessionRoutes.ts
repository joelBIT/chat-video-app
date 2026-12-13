import express from 'express';
import { signIn, signOut } from '../controllers/sessionController';

const router = express.Router();

router
    .route('/')
    .post(signIn)
    .delete(signOut);

export default router;
