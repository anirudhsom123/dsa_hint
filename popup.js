/**
 * popup.js
 *
 * This script runs in the extension popup (index.html).
 * It handles scraping the active tab for DSA problem text,
 * managing the UI state, and communicating with the Gemini API
 * to fetch a non-spoiler conceptual hint.
 */

// --- API Configuration (MANDATORY) ---
// Note: In a real independent Chrome extension, you would prompt the user
// for their API key and store it securely. Here, we use the canvas
// environment's placeholder.
const API_KEY = "AIzaSyAwK-1VnKDrM4uP5Gied6hA5rvSNXM9T48"; // Leave as-is, the Canvas environment injects the key at runtime
const API_URL = `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash-preview-05-20:generateContent?key=${API_KEY}`;
const MAX_RETRIES = 3;

// --- DOM Element References ---
const hintButton = document.getElementById('getHintButton');
const hintOutput = document.getElementById('hintOutput');
const loader = document.getElementById('loader');
const scrapedProblemDisplay = document.getElementById('scrapedProblemDisplay');
const scrapingStatus = document.getElementById('scrapingStatus');

/**
 * 1. Logic to scrape the problem text from the active tab.
 * This function will be injected and executed in the context of the LeetCode/HackerRank page.
 */
function scrapeProblemText() {
    // These selectors are common patterns used on DSA platforms like LeetCode.
    // They target the main title and description/content areas.
    const selectors = [
        'h4', // Common for problem titles
        'h3',
        '.problem-title', // LeetCode common class
        '.question-title',
        '[data-cy="question-title"]',
        '.description__2b0e', // Older LeetCode description
        '.content__u3Fc', // Older LeetCode main content
        '.x-question-detail', // General problem detail container
        '.markdown', // For markdown-rendered content
        '.problem-statement', // HackerRank common class
        'p' // Catch all for important paragraphs, should be used sparingly
    ];

    let problemText = '';
    const uniqueText = new Set();

    // Iterate through selectors and collect unique text content
    selectors.forEach(selector => {
        const elements = document.querySelectorAll(selector);
        elements.forEach(el => {
            // Check visibility and basic length sanity
            if (el.offsetWidth > 0 || el.offsetHeight > 0) {
                const text = el.innerText.trim();
                if (text.length > 30) { // Only collect substantial text
                    uniqueText.add(text);
                }
            }
        });
    });

    // Join the unique collected parts into a single string for the prompt
    problemText = Array.from(uniqueText).join('\n\n---\n\n');

    if (problemText.length < 100) {
        return "ERROR: Could not find significant problem text using standard selectors. Please ensure you are on a problem page.";
    }

    return problemText;
}

/**
 * 2. Fetches a hint from the Gemini API using the scraped problem text.
 * @param {string} problemText The text scraped from the DSA platform.
 */
async function fetchHint(problemText) {
    if (problemText.startsWith("ERROR:")) {
        throw new Error(problemText.replace("ERROR: ", ""));
    }

    const systemInstruction = {
        parts: [{
            text: `You are an expert Data Structures and Algorithms (DSA) coach. Your goal is to provide a single, non-spoiler conceptual hint to a student struggling with a problem.
            DO NOT provide any code, specific algorithms (like Dijkstra's or Merge Sort), or direct steps.
            Instead, guide the student's thinking towards the *category* of solution or the *key idea* needed.
            Keep the hint concise, encouraging, and focused on the conceptual step they might be missing.
            For example, if the problem involves finding a path, suggest thinking about graph representations or breadth/depth concepts, NOT the specific algorithm name.`
        }]
    };

    const userQuery = `The DSA problem description is:\n\n---\n\n${problemText}\n\n---\n\nBased ONLY on the problem description above, provide a single, non-spoiler conceptual hint to guide the student's thinking. Do not use markdown formatting (e.g., bold or lists).`;

    const payload = {
        contents: [{ parts: [{ text: userQuery }] }],
        systemInstruction: systemInstruction,
    };

    let lastError = null;
    for (let i = 0; i < MAX_RETRIES; i++) {
        try {
            const response = await fetch(API_URL, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(payload)
            });

            if (!response.ok) {
                const errorBody = await response.json();
                throw new Error(`API returned status ${response.status}: ${errorBody.error?.message || 'Unknown error'}`);
            }

            const result = await response.json();
            const text = result.candidates?.[0]?.content?.parts?.[0]?.text;

            if (text) {
                return text.trim();
            } else {
                throw new Error("API response was empty or malformed.");
            }
        } catch (error) {
            lastError = error;
            console.error(`Attempt ${i + 1} failed:`, error);
            if (i < MAX_RETRIES - 1) {
                // Exponential backoff: 1s, 2s, 4s
                await new Promise(resolve => setTimeout(resolve, Math.pow(2, i) * 1000));
            }
        }
    }

    throw new Error(`Failed to get hint after ${MAX_RETRIES} attempts. Last error: ${lastError.message}`);
}

/**
 * 3. Main handler for the button click.
 */
async function handleGetHint() {
    hintOutput.innerHTML = '';
    scrapedProblemDisplay.textContent = 'Attempting to scrape...';
    scrapingStatus.textContent = 'Status: Scraping active page...';
    loader.classList.remove('hidden');
    hintButton.disabled = true;

    try {
        // Step 1: Execute the scraping script in the active tab
        const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });

        if (!tab || !tab.id) {
            throw new Error("Could not find active tab information.");
        }

        // Execute the scrapeProblemText function in the context of the content page
        const results = await chrome.scripting.executeScript({
            target: { tabId: tab.id },
            func: scrapeProblemText,
        });

        const problemText = results[0]?.result || "ERROR: Failed to retrieve problem content.";

        // Update UI with the scraped text (or error)
        scrapedProblemDisplay.textContent = problemText.substring(0, 300) + '... (See Console for full text)';

        if (problemText.startsWith("ERROR:")) {
            scrapingStatus.textContent = `Status: Scraping Failed.`;
            hintOutput.textContent = problemText;
            throw new Error(problemText); // Stop here if scraping failed
        }

        scrapingStatus.textContent = `Status: Scraping successful (${problemText.length} chars). Generating hint...`;

        // Step 2: Fetch the hint from Gemini
        const hint = await fetchHint(problemText);

        // Step 3: Update UI with the hint
        hintOutput.textContent = hint;
        scrapingStatus.textContent = 'Status: Hint ready!';

    } catch (error) {
        console.error("Operation failed:", error);
        hintOutput.textContent = `An error occurred: ${error.message}`;
        scrapingStatus.textContent = 'Status: Operation Failed!';
    } finally {
        loader.classList.add('hidden');
        hintButton.disabled = false;
    }
}

// --- Initialization ---
document.addEventListener('DOMContentLoaded', () => {
    // Attach the main handler to the button
    if (hintButton) {
        hintButton.addEventListener('click', handleGetHint);
    } else {
        console.error("Hint button not found in the DOM.");
    }
});
