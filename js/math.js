/**
 * Solves a tridiagonal linear system of equations (Thomas algorithm).
 * Used for open paths in the standard Hobby algorithm.
 */
export function solveTridiagonal(a, b, c, d) {
    let n = d.length; 
    let c_prime = new Array(n).fill(0);
    let d_prime = new Array(n).fill(0);
    
    c_prime[0] = c[0] / b[0]; 
    d_prime[0] = d[0] / b[0];
    
    for (let i = 1; i < n; i++) {
        let m = 1.0 / (b[i] - a[i] * c_prime[i - 1]);
        if (i < n - 1) c_prime[i] = c[i] * m;
        d_prime[i] = (d[i] - a[i] * d_prime[i - 1]) * m;
    }
    
    let x = new Array(n); 
    x[n - 1] = d_prime[n - 1];
    
    for (let i = n - 2; i >= 0; i--) {
        x[i] = d_prime[i] - c_prime[i] * x[i + 1];
    }
    
    return x;
}

/**
 * Solves a general n x n system of equations (Gaussian elimination).
 * Used for closed (cyclic) curves because their matrix is not purely tridiagonal.
 */
export function solveMatrix(matrix, D) {
    let n = D.length;
    let A = [];
    
    for (let i = 0; i < n; i++) {
        A.push([...matrix[i], D[i]]);
    }
    
    for (let i = 0; i < n; i++) {
        let maxEl = Math.abs(A[i][i]), maxRow = i;
        for (let k = i + 1; k < n; k++) { 
            if (Math.abs(A[k][i]) > maxEl) { 
                maxEl = Math.abs(A[k][i]); 
                maxRow = k; 
            } 
        }
        
        let tmp = A[maxRow]; 
        A[maxRow] = A[i]; 
        A[i] = tmp;
        
        for (let k = i + 1; k < n; k++) {
            let c = -A[k][i] / A[i][i];
            for (let j = i; j < n + 1; j++) { 
                if (i === j) {
                    A[k][j] = 0; 
                } else {
                    A[k][j] += c * A[i][j]; 
                }
            }
        }
    }
    
    let x = new Array(n).fill(0);
    for (let i = n - 1; i >= 0; i--) {
        x[i] = A[i][n] / A[i][i];
        for (let k = i - 1; k >= 0; k--) {
            A[k][n] -= A[k][i] * x[i];
        }
    }
    
    return x;
}