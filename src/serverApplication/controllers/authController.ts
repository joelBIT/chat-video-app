import express from 'express';
import mongoose from 'mongoose';
import { addUserToCommonRooms, announceNewUser } from '../services/userService';
import { AppError } from '../errors/AppError';
import { createUser, deleteUser, usernameExists } from '../dao/userDAO';
import { removeMemberFromAllRooms } from '../dao/roomDAO';
import { clientKey, recordRegistration } from '../utils/rateLimit';

/**
 * Create new user in database if username is available.
 */
export async function registerUser(req: express.Request, res: express.Response, next: express.NextFunction): Promise<void> {
    const { username, password, passwordRepeat } = req.body;        // checkBody has verified that these are strings

    if (password !== passwordRepeat) {
        return next(new AppError("Passwords do not match.", 400));
    }

    try {
        if (await usernameExists(username)) {
            return next(new AppError(`Username ${username} is already in use. Choose a different username.`, 400));
        }

        const newUser = await createUser({ username, password });
        try {
            await addUserToCommonRooms(newUser.id);
        } catch (error) {
            // A user who is in none of the rooms could sign in but not use the chat, and the name would be taken. Undo the registration.
            await removeMemberFromAllRooms(newUser.id).catch((removeError: unknown) => console.log(removeError));
            await deleteUser(newUser.id).catch((deleteError: unknown) => console.log(deleteError));
            throw error;
        }
        recordRegistration(clientKey(req.ip));
        await announceNewUser(req.app.get("io"), newUser.id);        // Never fails: the registration is done either way

        res.status(201).json({
            success: true,
            message: `${newUser.username} successfully registered.`,
            data: newUser
        });
    } catch (error) {
        // Two registrations with the same name can both pass the check above; the unique index decides.
        if ((error as { code?: number }).code === 11000) {
            return next(new AppError(`Username ${username} is already in use. Choose a different username.`, 400));
        }

        if (error instanceof mongoose.Error.ValidationError) {
            return next(new AppError(error.message, 400));
        }

        console.log(error);
        next(new AppError("An error occurred during registration.", 500));
    }
}