import { useState, type SubmitEvent, type ReactElement } from "react";
import { useSocket } from "../../hooks";

export function LoginForm({close}: {close: () => void}): ReactElement {
    const [username, setUsername] = useState<string>('');
    const [password, setPassword] = useState<string>('');
    const { connect, errorMessage } = useSocket();

    /**
     * Runs when the button is clicked and when the user presses Enter in one of the inputs (both submit the form).
     * The browser does not start a submit while the submit button is disabled, but the check is repeated here
     * so the form never signs in with empty fields.
     */
    function signIn(event: SubmitEvent<HTMLFormElement>): void {
        event.preventDefault();             // Do not let the browser post the form and reload the page

        const trimmedUsername: string = username.trim();            // A keyboard suggestion can leave a space behind
        if (trimmedUsername.length < 1 || password.length < 1) {
            return;
        }

        connect(trimmedUsername, password);
    }

    return (
        <form id="loginForm" onSubmit={signIn}>
            <h1 className="loginForm-heading"> Sign in </h1>

            <input 
                className="login-input" 
                placeholder="Username"
                name="username"
                value={username}
                onChange={event => setUsername(event.target.value)} 
                autoComplete="username"
                autoCapitalize="none"
                autoCorrect="off"
                spellCheck={false}
            />

            <input 
                className="login-input" 
                placeholder="Password" 
                name="password"
                type="password"
                value={password}
                onChange={event => setPassword(event.target.value)} 
                autoComplete="current-password"
            />
            
            <button 
                className="app-button" 
                type="submit"
                disabled={username.trim().length < 1 || password.length < 1}
            > 
                Sign in
            </button>

            <h4 className="register-text">
                Want to register? Do it <div className="register-link" onClick={() => close()}> here </div>.
            </h4>

            {
                errorMessage.length > 0 ?
                    <h2 className="error-message"> {errorMessage} </h2>
                    : <></>
            }
        </form>
    )
}
