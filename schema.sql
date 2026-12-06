CREATE DATABASE IF NOT EXISTS apotek_afhiat_farma;
USE apotek_afhiat_farma;

CREATE TABLE categories (
    id INT AUTO_INCREMENT PRIMARY KEY,
    name VARCHAR(100) NOT NULL UNIQUE
);

CREATE TABLE suppliers (
    id INT AUTO_INCREMENT PRIMARY KEY,
    name VARCHAR(150) NOT NULL UNIQUE,
    address TEXT NULL,
    phone VARCHAR(50) NULL,
    npwp VARCHAR(50) NULL
);

CREATE TABLE products (
    id VARCHAR(20) PRIMARY KEY,
    category_id INT NOT NULL,
    name VARCHAR(150) NOT NULL,
    sell_unit VARCHAR(30) NOT NULL,
    buy_unit VARCHAR(30) NOT NULL,
    pack_content INT NOT NULL DEFAULT 1,
    sell_price DECIMAL(12, 2) NOT NULL DEFAULT 0,
    min_stock INT NOT NULL DEFAULT 10,
    safety_stock INT NOT NULL DEFAULT 5,
    lead_time_days INT NOT NULL DEFAULT 2,
    is_active BOOLEAN NOT NULL DEFAULT TRUE,
    FOREIGN KEY (category_id) REFERENCES categories(id)
);

CREATE TABLE purchase_invoices (
    id INT AUTO_INCREMENT PRIMARY KEY,
    supplier_id INT NOT NULL,
    invoice_number VARCHAR(100) NULL UNIQUE,
    purchase_date DATE NOT NULL,
    due_date DATE NULL,
    total_amount DECIMAL(14, 2) NOT NULL DEFAULT 0,
    status ENUM('UNPAID', 'PAID', 'NEEDS_REVIEW') NOT NULL DEFAULT 'UNPAID',
    FOREIGN KEY (supplier_id) REFERENCES suppliers(id)
);

CREATE TABLE stock_batches (
    id INT AUTO_INCREMENT PRIMARY KEY,
    invoice_id INT NULL,
    product_id VARCHAR(20) NOT NULL,
    batch_number VARCHAR(50) NULL,
    initial_qty INT NOT NULL,
    current_qty INT NOT NULL,
    unit VARCHAR(30) NOT NULL,
    expiry_date DATE NOT NULL,
    INDEX idx_fefo (product_id, expiry_date),
    FOREIGN KEY (invoice_id) REFERENCES purchase_invoices(id),
    FOREIGN KEY (product_id) REFERENCES products(id)
);

CREATE TABLE sales (
    id VARCHAR(30) PRIMARY KEY,
    transaction_date DATETIME NOT NULL,
    grand_total DECIMAL(14, 2) NOT NULL DEFAULT 0
);

CREATE TABLE sale_items (
    id INT AUTO_INCREMENT PRIMARY KEY,
    sale_id VARCHAR(30) NOT NULL,
    product_id VARCHAR(20) NOT NULL,
    batch_id INT NULL,
    quantity INT NOT NULL,
    unit VARCHAR(30) NOT NULL,
    unit_price DECIMAL(12, 2) NOT NULL,
    subtotal DECIMAL(14, 2) NOT NULL,
    FOREIGN KEY (sale_id) REFERENCES sales(id),
    FOREIGN KEY (product_id) REFERENCES products(id),
    FOREIGN KEY (batch_id) REFERENCES stock_batches(id)
);

CREATE TABLE stock_adjustments (
    id INT AUTO_INCREMENT PRIMARY KEY,
    product_id VARCHAR(20) NOT NULL,
    batch_id INT NULL,
    recorded_date DATE NOT NULL,
    quantity_out INT NOT NULL,
    unit VARCHAR(30) NOT NULL,
    expiry_date DATE NULL,
    reason TEXT NOT NULL,
    FOREIGN KEY (product_id) REFERENCES products(id),
    FOREIGN KEY (batch_id) REFERENCES stock_batches(id)
);
