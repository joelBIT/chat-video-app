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

// What a new username may consist of. Plain ASCII only: this rules out look-alike letters from other alphabets, zero-width and right-to-left
// characters and spaces, which could be used to imitate another user. The maximum is the schema's maxLength.
const USERNAME_PATTERN = /^[A-Za-z0-9_-]{1,10}$/;

/**
 * @returns     a message describing why the username is not acceptable for a new account, or null if it is.
 */
export function usernameProblem(username: string): string | null {
    if (!USERNAME_PATTERN.test(username)) {
        return "The username must be 1 to 10 characters long and can only contain the letters A-Z, digits, \"_\" and \"-\".";
    }

    return null;
}

export function assertString(value: unknown, name: string): asserts value is string {
    if (typeof value !== "string") {
        throw new AppError(`${name} must be a string.`, 400);
    }
}