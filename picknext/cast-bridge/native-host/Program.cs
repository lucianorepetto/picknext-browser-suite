using System.Diagnostics;
using System.Net.Http;
using System.Text;
using System.Text.Json;

internal static class Program
{
    private const string StatusUrl = "http://127.0.0.1:39877/api/status";

    private static async Task<bool> BridgeReady()
    {
        try
        {
            using var client = new HttpClient { Timeout = TimeSpan.FromMilliseconds(500) };
            using var response = await client.GetAsync(StatusUrl);
            return response.IsSuccessStatusCode;
        }
        catch { return false; }
    }

    private static async Task<bool> EnsureBridge()
    {
        if (await BridgeReady()) return true;
        var bridgeDir = Path.GetFullPath(Path.Combine(AppContext.BaseDirectory, "..", ".."));
        var server = Path.Combine(bridgeDir, "server.mjs");
        var start = new ProcessStartInfo
        {
            FileName = "node.exe",
            Arguments = $"\"{server}\"",
            WorkingDirectory = bridgeDir,
            UseShellExecute = false,
            CreateNoWindow = true,
            WindowStyle = ProcessWindowStyle.Hidden,
            RedirectStandardOutput = true,
            RedirectStandardError = true
        };
        try
        {
            var process = Process.Start(start);
            if (process is null) return false;
            _ = Task.Run(async () => { while (!process.StandardOutput.EndOfStream) await process.StandardOutput.ReadLineAsync(); });
            _ = Task.Run(async () => { while (!process.StandardError.EndOfStream) await process.StandardError.ReadLineAsync(); });
            for (var attempt = 0; attempt < 30; attempt++)
            {
                await Task.Delay(200);
                if (await BridgeReady()) return true;
                if (process.HasExited) break;
            }
        }
        catch { }
        return false;
    }

    private static async Task WriteMessage(object value)
    {
        var payload = Encoding.UTF8.GetBytes(JsonSerializer.Serialize(value));
        var stdout = Console.OpenStandardOutput();
        await stdout.WriteAsync(BitConverter.GetBytes(payload.Length));
        await stdout.WriteAsync(payload);
        await stdout.FlushAsync();
    }

    public static async Task Main()
    {
        var stdin = Console.OpenStandardInput();
        var lengthBytes = new byte[4];
        while (await stdin.ReadAsync(lengthBytes) == 4)
        {
            var length = BitConverter.ToInt32(lengthBytes, 0);
            if (length <= 0 || length > 1_048_576) break;
            var payload = new byte[length];
            var offset = 0;
            while (offset < length)
            {
                var read = await stdin.ReadAsync(payload.AsMemory(offset, length - offset));
                if (read == 0) return;
                offset += read;
            }
            var ready = await EnsureBridge();
            await WriteMessage(new { ok = ready, command = "ensure", error = ready ? (string?)null : "No se pudo iniciar Cast Bridge" });
        }
    }
}
