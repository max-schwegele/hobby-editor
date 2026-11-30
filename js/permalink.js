/**
 * permalink.js
 * Compresses the app state into a URL-safe Base64 string and vice versa.
 * Uses the browser's native CompressionStream API.
 */
import { showMessage } from './dialog.js';

// Converts the current library into a compressed permalink hash
export async function generatePermalink(libraryData, activeIndex) {
    // 1. Prepare data as compact JSON
    const data = { l: libraryData, i: activeIndex };
    const jsonStr = JSON.stringify(data);
    
    // 2. Compress JSON string (deflate-raw)
    const stream = new Blob([jsonStr]).stream();
    const compressedStream = stream.pipeThrough(new CompressionStream('deflate-raw'));
    const buffer = await new Response(compressedStream).arrayBuffer();
    
    // 3. Convert binary data to Base64
    let base64 = btoa(String.fromCharCode(...new Uint8Array(buffer)));
    
    // 4. Make Base64 URL-safe (no +, /, or =)
    const safeBase64 = base64.replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
    
    // 5. Assemble URL
    const url = new URL(window.location.href);
    url.hash = 'p=' + safeBase64;
    return url.toString();
}

// Reads the hash from the URL, decompresses it and returns the data
export async function loadFromPermalink() {
    const hash = window.location.hash;
    if (!hash.startsWith('#p=')) return null;
    
    try {
        // 1. Convert URL-safe Base64 back to normal Base64
        let safeBase64 = hash.substring(3);
        let base64 = safeBase64.replace(/-/g, '+').replace(/_/g, '/');
        while (base64.length % 4) { base64 += '='; }
        
        // 2. Convert Base64 to binary data (Uint8Array)
        const binaryStr = atob(base64);
        const uint8Array = new Uint8Array(binaryStr.length);
        for (let i = 0; i < binaryStr.length; i++) {
            uint8Array[i] = binaryStr.charCodeAt(i);
        }
        
        // 3. Decompress binary data
        const stream = new Blob([uint8Array]).stream();
        const decompressedStream = stream.pipeThrough(new DecompressionStream('deflate-raw'));
        const jsonStr = await new Response(decompressedStream).text();
        
        // 4. Parse JSON
        return JSON.parse(jsonStr);
    } catch (e) {
        console.error("Error decoding the permalink:", e);
        showMessage("This link is invalid or damaged, so it could not be opened.");
        return null;
    }
}