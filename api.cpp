#define WIN32_LEAN_AND_MEAN
#include <winsock2.h>
#include <ws2tcpip.h>
#include <climits>
#include <cmath>
#include <cstdlib>
#include <iostream>
#include <map>
#include <sstream>
#include <string>
#include "fleetmanager"

#pragma comment(lib, "Ws2_32.lib")

using namespace std;

string decode(string value) {
    string result;
    for (size_t i = 0; i < value.size(); ++i) {
        if (value[i] == '+') {
            result += ' ';
        } else if (value[i] == '%' && i + 2 < value.size()) {
            string hex = value.substr(i + 1, 2);
            char* end = NULL;
            long number = strtol(hex.c_str(), &end, 16);
            if (*end == '\0') {
                result += static_cast<char>(number);
                i += 2;
            } else {
                result += value[i];
            }
        } else {
            result += value[i];
        }
    }
    return result;
}

map<string, string> readForm(string body) {
    map<string, string> fields;
    size_t start = 0;
    while (start < body.size()) {
        size_t end = body.find('&', start);
        string item = body.substr(start, end == string::npos ? string::npos : end - start);
        size_t equals = item.find('=');
        string key = decode(item.substr(0, equals));
        string value = equals == string::npos ? "" : decode(item.substr(equals + 1));
        fields[key] = value;
        if (end == string::npos) break;
        start = end + 1;
    }
    return fields;
}

int readInteger(map<string, string>& fields, string name, int& value) {
    if (fields.find(name) == fields.end() || fields[name].empty()) return 0;
    char* end = NULL;
    long number = strtol(fields[name].c_str(), &end, 10);
    if (*end != '\0' || number < INT_MIN || number > INT_MAX) return 0;
    value = static_cast<int>(number);
    return 1;
}

int readNumber(map<string, string>& fields, string name, double& value) {
    if (fields.find(name) == fields.end() || fields[name].empty()) return 0;
    char* end = NULL;
    value = strtod(fields[name].c_str(), &end);
    return *end == '\0' && isfinite(value);
}

void sendResponse(SOCKET client, int status, string message, string origin) {
    string body = status == 204 ? "" : "{\"message\":\"" + message + "\"}";
    string statusText = status == 200 ? "OK"
        : status == 204 ? "No Content"
        : status == 403 ? "Forbidden" : "Bad Request";
    ostringstream response;
    response << "HTTP/1.1 " << status << " " << statusText << "\r\n"
             << "Content-Type: application/json; charset=utf-8\r\n"
             << "Content-Length: " << body.size() << "\r\n"
             << "Connection: close\r\n";

    if (origin == "null" || origin == "http://localhost:8080"
        || origin == "http://127.0.0.1:8080") {
        response << "Access-Control-Allow-Origin: " << origin << "\r\n"
                 << "Access-Control-Allow-Methods: GET, POST, OPTIONS\r\n"
                 << "Access-Control-Allow-Headers: Content-Type\r\n";
    }
    response << "\r\n" << body;

    string data = response.str();
    size_t sent = 0;
    while (sent < data.size()) {
        int count = send(client, data.c_str() + sent, static_cast<int>(data.size() - sent), 0);
        if (count <= 0) break;
        sent += static_cast<size_t>(count);
    }
}

void seedFleet(DroneFleetManager& manager) {
    manager = DroneFleetManager();
    manager.addDrone(Drone(1, 100, 5));
    manager.addDrone(Drone(2, 50, 10));
    manager.addDrone(Drone(3, 20, 2));
    manager.addPackage(Package(101, "Hospital", 10, 10, 3, 2));
    manager.addPackage(Package(102, "Airport", 30, 40, 4, 1));
    manager.addPackage(Package(103, "Warehouse", 5, 5, 8, 3));
}

void handleClient(SOCKET client, DroneFleetManager& manager) {
    string request;
    char buffer[4096];
    size_t headerEnd = string::npos;
    while (headerEnd == string::npos) {
        int count = recv(client, buffer, sizeof(buffer), 0);
        if (count <= 0) return;
        request.append(buffer, count);
        if (request.size() > 65536) {
            sendResponse(client, 400, "Request is too large.", "");
            return;
        }
        headerEnd = request.find("\r\n\r\n");
    }

    string headers = request.substr(0, headerEnd);
    istringstream headerStream(headers);
    string method;
    string path;
    string version;
    headerStream >> method >> path >> version;

    string origin;
    size_t lineStart = headers.find("\r\n");
    while (lineStart != string::npos) {
        lineStart += 2;
        size_t lineEnd = headers.find("\r\n", lineStart);
        string line = headers.substr(lineStart, lineEnd == string::npos ? string::npos : lineEnd - lineStart);
        if (line.find("Origin: ") == 0) {
            origin = line.substr(8);
            break;
        }
        lineStart = lineEnd;
    }

    if (origin != "" && origin != "null" && origin != "http://localhost:8080"
        && origin != "http://127.0.0.1:8080") {
        sendResponse(client, 403, "This origin is not allowed.", "");
        return;
    }

    if (method == "OPTIONS") {
        sendResponse(client, 204, "", origin);
        return;
    }

    size_t contentLength = 0;
    size_t lengthPosition = headers.find("Content-Length: ");
    if (lengthPosition != string::npos) {
        lengthPosition += 16;
        contentLength = static_cast<size_t>(strtoul(headers.c_str() + lengthPosition, NULL, 10));
    }
    size_t bodyStart = headerEnd + 4;
    while (request.size() < bodyStart + contentLength) {
        int count = recv(client, buffer, sizeof(buffer), 0);
        if (count <= 0) return;
        request.append(buffer, count);
    }
    string body = request.substr(bodyStart, contentLength);

    if (method == "GET" && path == "/api/state") {
        sendResponse(client, 200, "C++ backend ready.", origin);
        return;
    }

    if (method != "POST") {
        sendResponse(client, 400, "Unsupported request.", origin);
        return;
    }

    if (path == "/api/reset") {
        seedFleet(manager);
        sendResponse(client, 200, "C++ backend connected.", origin);
        return;
    }

    map<string, string> fields = readForm(body);
    if (path == "/api/drone") {
        int id;
        double battery;
        double payload;
        if (!readInteger(fields, "id", id) || !readNumber(fields, "battery", battery)
            || !readNumber(fields, "maxPayload", payload)) {
            sendResponse(client, 400, "Invalid drone details.", origin);
            return;
        }
        manager.addDrone(Drone(id, battery, payload));
        sendResponse(client, 200, "Drone action sent to C++ backend.", origin);
    } else if (path == "/api/package") {
        int id;
        int priority;
        double x;
        double y;
        double weight;
        if (!readInteger(fields, "id", id) || !readInteger(fields, "priority", priority)
            || !readNumber(fields, "x", x) || !readNumber(fields, "y", y)
            || !readNumber(fields, "weight", weight) || fields.find("destination") == fields.end()) {
            sendResponse(client, 400, "Invalid package details.", origin);
            return;
        }
        manager.addPackage(Package(id, fields["destination"], x, y, weight, priority));
        sendResponse(client, 200, "Package action sent to C++ backend.", origin);
    } else if (path == "/api/dispatch") {
        manager.dispatchNext();
        sendResponse(client, 200, "Dispatch action sent to C++ backend.", origin);
    } else if (path == "/api/recharge") {
        int id;
        if (!readInteger(fields, "id", id)) {
            sendResponse(client, 400, "Invalid drone ID.", origin);
            return;
        }
        manager.rechargeDrone(id);
        sendResponse(client, 200, "Recharge action sent to C++ backend.", origin);
    } else {
        sendResponse(client, 400, "Unknown API action.", origin);
    }
}

int main() {
    WSADATA winsockData;
    if (WSAStartup(MAKEWORD(2, 2), &winsockData) != 0) {
        cerr << "Could not start the Windows networking service." << endl;
        return 1;
    }

    DroneFleetManager manager;
    seedFleet(manager);

    SOCKET server = socket(AF_INET, SOCK_STREAM, IPPROTO_TCP);
    if (server == INVALID_SOCKET) {
        cerr << "Could not create the API server socket." << endl;
        WSACleanup();
        return 1;
    }

    sockaddr_in address;
    address.sin_family = AF_INET;
    address.sin_addr.s_addr = htonl(INADDR_LOOPBACK);
    address.sin_port = htons(8081);
    if (bind(server, reinterpret_cast<sockaddr*>(&address), sizeof(address)) == SOCKET_ERROR
        || listen(server, SOMAXCONN) == SOCKET_ERROR) {
        cerr << "Could not start the API server on port 8081." << endl;
        closesocket(server);
        WSACleanup();
        return 1;
    }

    cout << "C++ backend ready at http://127.0.0.1:8081. Open index.html in your browser." << endl;
    while (1) {
        SOCKET client = accept(server, NULL, NULL);
        if (client == INVALID_SOCKET) continue;
        handleClient(client, manager);
        shutdown(client, SD_SEND);
        closesocket(client);
    }
}
