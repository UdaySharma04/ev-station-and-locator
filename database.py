import sqlite3
import os

DB_PATH = 'charging_stations.db'

def get_db_connection():
    conn = sqlite3.connect(DB_PATH)
    conn.row_factory = sqlite3.Row
    return conn

def init_db():
    conn = get_db_connection()
    cursor = conn.cursor()

    # Create Stations table
    cursor.execute('''
        CREATE TABLE IF NOT EXISTS stations (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            name TEXT NOT NULL,
            lat REAL NOT NULL,
            lng REAL NOT NULL,
            total_slots INTEGER NOT NULL,
            available_slots INTEGER NOT NULL,
            charger_types TEXT NOT NULL,
            arrival_rate REAL NOT NULL,
            service_rate REAL NOT NULL,
            is_active BOOLEAN NOT NULL DEFAULT 1
        )
    ''')

    # Create Bookings table
    cursor.execute('''
        CREATE TABLE IF NOT EXISTS bookings (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            booking_id TEXT UNIQUE NOT NULL,
            station_id INTEGER NOT NULL,
            vehicle_number TEXT NOT NULL,
            name TEXT NOT NULL,
            charger_preference TEXT NOT NULL,
            time_slot TEXT NOT NULL,
            status TEXT NOT NULL DEFAULT 'Upcoming',
            FOREIGN KEY (station_id) REFERENCES stations (id)
        )
    ''')

    # Create Users table
    cursor.execute('''
        CREATE TABLE IF NOT EXISTS users (
            vehicle_number TEXT PRIMARY KEY,
            name TEXT NOT NULL,
            current_battery REAL,
            max_range REAL
        )
    ''')

    # Check if we need to seed
    cursor.execute('SELECT COUNT(*) FROM stations')
    if cursor.fetchone()[0] == 0:
        seed_data = [
            ('MP Nagar Hub', 23.2330, 77.4300, 10, 4, 'Slow,Fast,Rapid', 2.0, 3.0),
            ('DB City Mall', 23.2325, 77.4275, 15, 12, 'Fast,Rapid', 1.5, 4.0),
            ('New Market Station', 23.2340, 77.4000, 5, 0, 'Slow,Fast', 4.0, 4.2),
            ('Habibganj EV Point', 23.2185, 77.4335, 20, 18, 'Rapid', 0.5, 5.0),
            ('Bairagarh Express', 23.2725, 77.3400, 8, 2, 'Fast', 3.5, 4.0),
            ('Kolar Road Charge', 23.1900, 77.4100, 6, 6, 'Slow', 1.0, 2.0),
            ('Arera Colony Station', 23.2100, 77.4200, 25, 5, 'Fast,Rapid', 5.0, 6.0),
            ('Raja Bhoj Airport', 23.2878, 77.3390, 12, 8, 'Slow,Fast', 2.5, 3.5)
        ]
        
        for station in seed_data:
            cursor.execute('''
                INSERT INTO stations (name, lat, lng, total_slots, available_slots, charger_types, arrival_rate, service_rate)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?)
            ''', station)
            
    conn.commit()
    conn.close()

if __name__ == '__main__':
    init_db()
    print("Database initialized and seeded successfully.")
