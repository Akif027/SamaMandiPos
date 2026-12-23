package com.samamandi.pos;

import android.Manifest;
import android.annotation.SuppressLint;
import android.bluetooth.BluetoothAdapter;
import android.bluetooth.BluetoothDevice;
import android.bluetooth.BluetoothSocket;
import android.content.pm.PackageManager;
import android.os.Build;
import android.util.Base64;

import androidx.core.app.ActivityCompat;

import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;

import java.io.IOException;
import java.io.OutputStream;
import java.net.InetSocketAddress;
import java.net.Socket;
import java.util.Set;
import java.util.UUID;

@CapacitorPlugin(
    name = "EscPosPrinter",
    permissions = {
        @Permission(
            alias = "bluetooth",
            strings = {
                Manifest.permission.BLUETOOTH,
                Manifest.permission.BLUETOOTH_ADMIN,
                Manifest.permission.BLUETOOTH_CONNECT,
                Manifest.permission.BLUETOOTH_SCAN,
                Manifest.permission.ACCESS_FINE_LOCATION,
                Manifest.permission.ACCESS_COARSE_LOCATION
            }
        )
    }
)
public class EscPosPrinterPlugin extends Plugin {
    private static final UUID SPP_UUID =
        UUID.fromString("00001101-0000-1000-8000-00805F9B34FB");

    @PluginMethod
    public void listBondedDevices(PluginCall call) {
        if (!hasBluetoothPermission()) {
            requestPermissionForAlias("bluetooth", call, "permissionCallback");
            return;
        }
        respondBondedDevices(call);
    }

    @PermissionCallback
    private void permissionCallback(PluginCall call) {
        if (!hasBluetoothPermission()) {
            call.reject("Bluetooth permission denied. Allow Nearby devices / Bluetooth for Sama Mandi POS.");
            return;
        }
        String method = call.getMethodName();
        if ("printBluetooth".equals(method) || call.getString("address") != null) {
            printBluetooth(call);
            return;
        }
        respondBondedDevices(call);
    }

    @SuppressLint("MissingPermission")
    private void respondBondedDevices(PluginCall call) {
        BluetoothAdapter adapter = BluetoothAdapter.getDefaultAdapter();
        JSObject result = new JSObject();
        JSArray devices = new JSArray();

        if (adapter == null) {
            result.put("devices", devices);
            result.put("error", "Bluetooth not available on this device");
            call.resolve(result);
            return;
        }
        if (!adapter.isEnabled()) {
            result.put("devices", devices);
            result.put("error", "Bluetooth is turned off — turn it on and try again");
            call.resolve(result);
            return;
        }

        Set<BluetoothDevice> bonded = adapter.getBondedDevices();
        if (bonded != null) {
            for (BluetoothDevice device : bonded) {
                JSObject row = new JSObject();
                String name = device.getName();
                row.put("name", name != null ? name : "Unknown");
                row.put("address", device.getAddress());
                devices.put(row);
            }
        }
        result.put("devices", devices);
        if (devices.length() == 0) {
            result.put(
                "error",
                "No paired printers. Pair TVS 3230 in Android Bluetooth settings first."
            );
        }
        call.resolve(result);
    }

    @PluginMethod
    public void printBluetooth(PluginCall call) {
        if (!hasBluetoothPermission()) {
            requestPermissionForAlias("bluetooth", call, "permissionCallback");
            return;
        }

        String address = call.getString("address");
        String dataBase64 = call.getString("dataBase64");
        if (address == null || address.isEmpty()) {
            call.reject("Bluetooth printer address required");
            return;
        }
        if (dataBase64 == null || dataBase64.isEmpty()) {
            call.reject("Print data required");
            return;
        }

        byte[] payload;
        try {
            payload = Base64.decode(dataBase64, Base64.DEFAULT);
        } catch (IllegalArgumentException e) {
            call.reject("Invalid print data");
            return;
        }

        final byte[] bytes = payload;
        final String mac = address;

        new Thread(() -> {
            BluetoothSocket socket = null;
            try {
                BluetoothAdapter adapter = BluetoothAdapter.getDefaultAdapter();
                if (adapter == null) {
                    call.reject("Bluetooth not available");
                    return;
                }
                if (!adapter.isEnabled()) {
                    call.reject("Bluetooth is turned off");
                    return;
                }

                BluetoothDevice device = adapter.getRemoteDevice(mac);
                try {
                    adapter.cancelDiscovery();
                } catch (Exception ignored) {}

                try {
                    socket = device.createRfcommSocketToServiceRecord(SPP_UUID);
                    socket.connect();
                } catch (IOException first) {
                    try {
                        if (socket != null) {
                            try { socket.close(); } catch (Exception ignored) {}
                        }
                        socket = (BluetoothSocket) device
                            .getClass()
                            .getMethod("createRfcommSocket", int.class)
                            .invoke(device, 1);
                        socket.connect();
                    } catch (Exception second) {
                        call.reject(
                            "Could not connect to Bluetooth printer: "
                                + (first.getMessage() != null
                                    ? first.getMessage()
                                    : "connection failed")
                        );
                        return;
                    }
                }

                OutputStream out = socket.getOutputStream();
                out.write(bytes);
                out.flush();
                try { Thread.sleep(250); } catch (InterruptedException ignored) {}

                JSObject ok = new JSObject();
                ok.put("ok", true);
                call.resolve(ok);
            } catch (Exception e) {
                call.reject(
                    e.getMessage() != null ? e.getMessage() : "Bluetooth print failed"
                );
            } finally {
                if (socket != null) {
                    try { socket.close(); } catch (IOException ignored) {}
                }
            }
        }).start();
    }

    @PluginMethod
    public void printTcp(PluginCall call) {
        String host = call.getString("host");
        Integer port = call.getInt("port", 9100);
        String dataBase64 = call.getString("dataBase64");

        if (host == null || host.trim().isEmpty()) {
            call.reject("Printer IP / host required");
            return;
        }
        if (dataBase64 == null || dataBase64.isEmpty()) {
            call.reject("Print data required");
            return;
        }

        byte[] payload;
        try {
            payload = Base64.decode(dataBase64, Base64.DEFAULT);
        } catch (IllegalArgumentException e) {
            call.reject("Invalid print data");
            return;
        }

        final String ip = host.trim();
        final int tcpPort = port != null ? port : 9100;
        final byte[] bytes = payload;

        new Thread(() -> {
            Socket socket = null;
            try {
                socket = new Socket();
                socket.connect(new InetSocketAddress(ip, tcpPort), 8000);
                socket.setSoTimeout(8000);
                OutputStream out = socket.getOutputStream();
                out.write(bytes);
                out.flush();
                try { Thread.sleep(200); } catch (InterruptedException ignored) {}

                JSObject ok = new JSObject();
                ok.put("ok", true);
                call.resolve(ok);
            } catch (Exception e) {
                call.reject(
                    e.getMessage() != null
                        ? e.getMessage()
                        : "Wi‑Fi / network print failed"
                );
            } finally {
                if (socket != null) {
                    try { socket.close(); } catch (IOException ignored) {}
                }
            }
        }).start();
    }

    private boolean hasBluetoothPermission() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            return ActivityCompat.checkSelfPermission(
                    getContext(),
                    Manifest.permission.BLUETOOTH_CONNECT
                )
                == PackageManager.PERMISSION_GRANTED;
        }
        // Pre-Android 12: Bluetooth is normal permission; location helps discovery on some OEMs
        return true;
    }
}
