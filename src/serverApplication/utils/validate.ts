import { AppError } from "../errors/AppError";
import { MAX_PASSWORD_LENGTH, MIN_PASSWORD_LENGTH } from "./constants";

/**
 * @returns     a message describing why the password is not acceptable, or null if it is.
 */
export function passwordProblem(password: string): string | null {
    if (password.length < MIN_PASSWORD_LENGTH) {
        return `The password must be at least ${MIN_PASSWORD_LENGTH} characters.`;
    }
    if (password.length > MAX_PASSWORD_LENGTH) {
        return `The password can be at most ${MAX_PASSWORD_LENGTH} characters.`;
    }
    if (password.trim().length === 0) {
        return "The password cannot consist only of spaces.";
    }

    return null;
}

export function assertString(value: unknown, name: string): asserts value is string {
    if (typeof value !== "string") {
        throw new AppError(`${name} must be a string.`, 400);
    }
}