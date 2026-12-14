import { useRef, useState, type SubmitEvent, type ReactElement } from "react";
import type { ActionState } from "../../types";
import { REGISTER_ENDPOINT } from "../../serverApplication/utils/constants";

/**
 * Form used to create a new user in the database.
 */
export function RegisterForm({close}: { close: () => void}): ReactElement {
    const [username, setUsername] = useState<string>('');
    const [password, setPassword] = useState<string>('');
    const [passwordRepeat, setPasswordRepeat] = useState<string>('');
    const [response, setResponse] = useState<ActionState>({message: '', success: false});
    const [isSubmitting, setIsSubmitting] = useState<boolean>(false);           // Drives the disabled button
    const submitting = useRef<boolean>(false);                                  // Synchronous guard against double submits

    /**
     * Runs when the button is clicked and when the user presses Enter in one of the inputs (both submit the form).
     * The browser does not start a submit while the submit button is disabled, but the check is repeated here
     * so the form never registers with empty fields.
     */
    function handleSubmit(event: SubmitEvent<HTMLFormElement>): void {
        event.preventDefault();             // Do not let the browser post the form and reload the page

        if (username.trim().length < 1 || password.length < 1 || passwordRepeat.length < 1) {
            return;
        }

        void register();
    }

    async function register(): Promise<void> {
        if (submitting.current) {
            return;                 // A request is already in flight; a ref updates immediately, unlike state
        }

        submitting.current = true;
        setIsSubmitting(true);
        try {
            const response = await fetch(REGISTER_ENDPOINT, {
                method: 'post',
                headers: {'Content-Type':'application/json'},
                body: JSON.stringify({ username: username.trim(), password, passwordRepeat })
            });

            // response.json() throws if the server answered with something other than JSON (e.g., an HTML page from a redirect).
            const data: { success?: unknown, message?: unknown } | null = await response.json().catch(() => null);

            const result: ActionState = {
                success: response.ok && data?.success === true,
                message: typeof data?.message === "string" ? data.message
                    : `The server sent an unexpected response (status ${response.status}). Please try again later.`
            };

            setResponse(result);
            if (result.success) {
                setUsername('');
                setPassword('');
                setPasswordRepeat('');
            }
        } catch (error) {
            console.log(error);
            setResponse({ success: false, message: "Could not reach the server. Check your connection and try again." });
        } finally {
            submitting.current = false;         // Always release the guard, whatever happened
            setIsSubmitting(false);
        }
    }

    return (
        <form id="registerForm" onSubmit={handleSubmit}>
            <h1 className="registerForm-heading"> Registration </h1>
            <p className="register-text"> Username: up to 10 letters (A-Z), digits, _ or -. Password: at least 6 characters. </p>

            <input 
                className="register-input" 
                placeholder="Username" 
                name="username"
                maxLength={10}
                value={username}
                onChange={event => setUsername(event.target.value)} 
                autoComplete="off"
                autoCapitalize="none"
                autoCorrect="off"
                spellCheck={false}
            />

            <input 
                className="register-input" 
                placeholder="Password" 
                name="password"
                type="password"
                value={password}
                onChange={event => setPassword(event.target.value)} 
                autoComplete="new-password"
            />

            <input 
                className="register-input" 
                placeholder="Repeat Password" 
                name="passwordRepeat"
                type="password"
                value={passwordRepeat}
                onChange={event => setPasswordRepeat(event.target.value)} 
                autoComplete="new-password"
            />
            
            <button 
                className="app-button" 
                type="submit"
                disabled={isSubmitting || username.trim().length < 1 || password.length < 1 || passwordRepeat.length < 1}
            > 
                Register
            </button>

            <h4 className="login-text">
                Want to sign in? Do it <div className="login-link" onClick={() => close()}> here </div>.
            </h4>

            {
                response.message.length > 0 && response.success ?
                    <h2 className="message"> {response.message} </h2>
                    : <></>
            }

            {
                response.message.length > 0 && !response.success ?
                    <h2 className="error-message"> {response.message} </h2>
                    : <></>
            }
        </form>
    )
}
